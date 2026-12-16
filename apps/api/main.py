"""QUONTRA API — FastAPI application.

Services exposed:
  1  Market Data Service          /api/markets/*
  2  Exchange Adapter Service     (marketdata adapters, provider-gated)
  3  Historical Data Service      /api/markets/{m}/candles
  4  WebSocket Manager            /ws
  5  Chart Data Service           /api/markets/{m}/chart
  6  Strategy Engine              /api/strategies
  7  Technical Indicator Engine   (quontra_api.indicators)
  8  AI Analysis Service          /api/analyze + /api/ai/explain
  9  Signal Generation Service    /api/signals
 10  Backtesting Engine           /api/backtest
 11  Paper Trading Engine         /api/paper/*
 12  Notification Service         /api/notifications/*
"""

from __future__ import annotations

import asyncio
import os
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Query, Request, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import httpx

from quontra_api.alerts import ALERT_LEGACY_COLS, check_alerts, get_spec
from quontra_api.auth import AuthUser, get_current_user
from quontra_api.backtest import BacktestConfig, BacktestEngine, run_portfolio
from quontra_api.channels import deliver as deliver_external
from quontra_api.config import get_settings
from quontra_api.engine import AnalysisEngine, position_management_view
from quontra_api.marketdata import (
    DataNotConfigured,
    Market,
    MarketDataError,
    MarketDataService,
    TIMEFRAME_SECONDS,
)
from quontra_api.monitor import SignalMonitor, WatchTarget
from quontra_api.nl_screen import parse_screen_query
from quontra_api.intel import (
    REAL_EXECUTION_ENABLED,
    ExecutionGuard,
    Limits,
    accuracy_stats,
    analyze_intel,
    evaluate_outcome,
)
from quontra_api.mt5 import MT5Bridge
from quontra_api.mt5_signals import SignalStore, build_mt5_signal, performance_stats
from quontra_api.notifications import NotificationService, NotificationSettings
from quontra_api.paper import PaperTradingEngine
from quontra_api.strategies import CATEGORIES, list_strategies, market_recommended
from quontra_api.supabase_client import SupabaseClient
from quontra_api.ws import ConnectionManager

# ----------------------------------------------------------------- services
settings = get_settings()
md_service = MarketDataService()
db = SupabaseClient()
engine = AnalysisEngine(md_service)
backtester = BacktestEngine(md_service)
paper_engine = PaperTradingEngine(
    md_service,
    settings.paper_starting_balance,
    settings.paper_commission_bps,
    settings.paper_slippage_bps,
)
notifications = NotificationService()
intel_guard = ExecutionGuard(Limits())
_intel_watch: dict[str, dict[str, Any]] = {}
_intel_outcomes: list[dict[str, Any]] = []
_intel_history: list[dict[str, Any]] = []
mt5_bridge = MT5Bridge()
mt5_signals = SignalStore()
_mt5_trades: list[dict[str, Any]] = []


async def persist_signal(signal: dict[str, Any]) -> None:
    if not db.configured or not signal.get("user_id"):
        return
    row = {
        "id": signal.get("id") or str(uuid.uuid4()),
        "user_id": signal["user_id"],
        "market": signal["market"],
        "symbol": signal["instrument"],
        "strategy_key": signal["strategy"],
        "strategy_name": signal.get("strategy_name", signal["strategy"]),
        "direction": signal["direction"],
        "timeframe": signal["timeframe"],
        "entry": signal.get("entry"),
        "stop_loss": signal.get("stop_loss"),
        "targets": signal.get("targets") or [],
        "risk_reward": signal.get("risk_reward"),
        "confidence": signal.get("confidence", 0),
        "explanation": signal.get("explanation", ""),
        "invalidation": signal.get("invalidation", ""),
        "conditions_met": signal.get("conditions_met") or [],
        "conditions_failed": signal.get("conditions_failed") or [],
        "status": signal.get("status", "active"),
        "dedupe_key": signal.get("dedupe_key"),
    }
    await db.upsert("signals", row, on_conflict="id")
    # Also insert into global activity feed for live feed
    try:
        await db.insert(
            "activity_feed",
            {
                "id": str(uuid.uuid4()),
                "kind": "signal",
                "market": signal["market"],
                "symbol": signal["symbol"],
                "title": f"{signal.get('direction', 'HOLD')} {signal['symbol']} · {signal.get('strategy', 'Strategy')} · {signal['timeframe']}",
                "body": f"confidence {signal.get('confidence', 0)}% — {signal.get('explanation', '')[:120]}",
                "meta": {
                    "signal_id": signal["id"],
                    "direction": signal.get("direction"),
                    "confidence": signal.get("confidence"),
                },
            },
        )
    except Exception:
        pass  # keep signal flow alive


async def notify(
    kind: str, title: str, payload: dict[str, Any], user_id: str | None = None
) -> None:
    await notifications.push(kind, title, payload, user_id=user_id)
    if user_id and db.configured:
        try:
            await db.insert(
                "notification_events",
                {
                    "id": str(uuid.uuid4()),
                    "user_id": user_id,
                    "kind": kind,
                    "title": title,
                    "body": str(payload)[:500],
                },
            )
        except Exception:
            pass
        asyncio.create_task(_deliver_external(user_id, kind, title, payload))


async def _deliver_external(
    user_id: str, kind: str, title: str, payload: dict[str, Any]
) -> None:
    """Telegram/webhook fan-out — best-effort, never blocks signal flow."""
    try:
        [profile] = await db.select("profiles", {"id": f"eq.{user_id}"}) or [None]
        prefs = (profile or {}).get("preferences") or {}
        kind_prefs = (prefs.get("notifications") or {}).get(kind) or {}
        if kind_prefs.get("enabled") is False:
            return
        confidence = payload.get("confidence")
        min_conf = kind_prefs.get("min_confidence") or 0
        if (
            kind == "signal"
            and confidence is not None
            and isinstance(confidence, (int, float))
            and confidence < min_conf
        ):
            return
        await deliver_external(prefs, kind, title, payload)
    except Exception:
        pass


# PostgREST rejects unknown columns — only send real table columns.
_ORDER_COLS = (
    "id", "user_id", "idempotency_key", "market", "symbol", "side", "type",
    "quantity", "price", "status", "reason", "created_at",
    "commission", "slippage_applied", "expires_at",
    "stop_loss", "take_profit",
)
_POSITION_COLS = (
    "id", "user_id", "market", "symbol", "side", "quantity", "entry_price",
    "stop_loss", "take_profit", "opened_at", "closed_at", "exit_price",
    "realized_pnl", "margin_held", "commission_paid",
)
# pre-0005_paper_realism shapes — used only to retry once the migration is
# pending so paper trading keeps working before the new columns exist.
_ORDER_COLS_LEGACY = (
    "id", "user_id", "idempotency_key", "market", "symbol", "side", "type",
    "quantity", "price", "status", "reason", "created_at",
)
_POSITION_COLS_LEGACY = (
    "id", "user_id", "market", "symbol", "side", "quantity", "entry_price",
    "stop_loss", "take_profit", "opened_at", "closed_at", "exit_price",
    "realized_pnl",
)


def _pick(row: dict[str, Any], cols: tuple[str, ...]) -> dict[str, Any]:
    return {k: row[k] for k in cols if k in row}


async def _insert_paper_order(order: dict[str, Any]) -> None:
    """Insert an order, retrying with legacy columns until the migration runs."""
    try:
        await db.insert("paper_orders", _pick(order, _ORDER_COLS))
        return
    except RuntimeError as exc:
        if "column" not in str(exc).lower():
            raise
    legacy = _pick(order, _ORDER_COLS_LEGACY)
    if legacy.get("status") == "open":
        legacy["status"] = "pending"  # pre-migration status CHECK has no 'open'
    await db.insert("paper_orders", legacy)


# pre-migration status CHECK only allows filled|pending|rejected
_LEGACY_STATUS = {"open": "pending", "expired": "rejected"}


async def _update_paper_order(guard: dict[str, str], patch: dict[str, Any]) -> None:
    """Patch an order row, degrading to legacy columns until the migration runs."""
    try:
        await db.update("paper_orders", guard, patch)
        return
    except RuntimeError as exc:
        msg = str(exc).lower()
        if "column" not in msg and "violates" not in msg:
            raise
    legacy = {k: v for k, v in patch.items() if k in _ORDER_COLS_LEGACY}
    if isinstance(legacy.get("status"), str):
        legacy["status"] = _LEGACY_STATUS.get(legacy["status"], legacy["status"])
    await db.update("paper_orders", guard, legacy)


async def _upsert_paper_position(position: dict[str, Any]) -> None:
    try:
        await db.upsert(
            "paper_positions", _pick(position, _POSITION_COLS), on_conflict="id"
        )
        return
    except RuntimeError as exc:
        if "column" not in str(exc).lower():
            raise
    await db.upsert(
        "paper_positions", _pick(position, _POSITION_COLS_LEGACY), on_conflict="id"
    )


async def _close_paper_position_row(
    position: dict[str, Any], order: dict[str, Any]
) -> None:
    """Persist a stop/target/limit close on the position row."""
    patch: dict[str, Any] = {
        "closed_at": order["created_at"],
        "exit_price": order["price"],
        "realized_pnl": position.get("realized_pnl", 0),
        "margin_held": 0,
        "commission_paid": 0,
    }
    try:
        await db.update(
            "paper_positions", {"id": f"eq.{position['id']}"}, patch
        )
        return
    except RuntimeError as exc:
        if "column" not in str(exc).lower():
            raise
    for k in ("margin_held", "commission_paid"):
        patch.pop(k, None)
    await db.update("paper_positions", {"id": f"eq.{position['id']}"}, patch)


monitor = SignalMonitor(engine, persist=persist_signal, notify=notify)
ws_manager = ConnectionManager(md_service)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await _load_monitor_targets()
    monitor.start()
    heartbeat = asyncio.create_task(_heartbeat_loop())
    keepalive = asyncio.create_task(_keepalive_loop())
    alerts = asyncio.create_task(_alerts_loop())
    yield
    await monitor.stop()
    heartbeat.cancel()
    keepalive.cancel()
    alerts.cancel()
    await md_service.close()
    await db.close()


async def _load_monitor_targets() -> None:
    """Restore persisted monitor targets so restarts never drop live monitoring."""
    if not db.configured:
        return
    try:
        rows = await db.select("monitor_targets", {}, limit=500)
    except Exception:
        return
    for row in rows:
        try:
            monitor.add_target(
                WatchTarget(
                    user_id=row["user_id"],
                    market=row["market"],
                    symbol=row["symbol"],
                    strategy_key=row["strategy_key"],
                    timeframe=row["timeframe"],
                    params=row.get("params") or {},
                )
            )
        except Exception:
            continue


async def _heartbeat_loop() -> None:
    while True:
        await asyncio.sleep(15)
        try:
            await ws_manager.push_heartbeat()
        except Exception:
            pass


async def _keepalive_loop() -> None:
    """Self-ping the public URL so Render's free tier never spins down while
    monitor targets are active (a spun-down service stops evaluating signals)."""
    base = (get_settings().render_external_url or "").rstrip("/")
    if not base:
        return
    while True:
        await asyncio.sleep(600)
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                await client.get(f"{base}/health")
        except Exception:
            pass


async def _check_alerts() -> None:
    """Evaluate price alerts (13 conditions, re-arm with cooldown).

    Thin wrapper around quontra_api.alerts so tests can monkeypatch the
    module-level db/md_service/notify dependencies.
    """
    await check_alerts(db=db, md=md_service, notify=notify)


async def _check_paper_automation() -> None:
    """Auto-close paper positions on SL/TP and fill resting limit orders.

    Runs on the same 30s cadence as price alerts so stop/target orders behave
    like a real broker even when nobody has the page open.
    """
    now_iso = datetime.now(timezone.utc).isoformat()

    # ---- stop-loss / take-profit auto exits -------------------------------
    open_positions = await db.select(
        "paper_positions", {"closed_at": "is.null"}, limit=500
    )
    by_user: dict[str, list[dict[str, Any]]] = {}
    for p in open_positions:
        uid = str(p.get("user_id") or "")
        if uid:
            by_user.setdefault(uid, []).append(p)
    for user_id, positions in by_user.items():
        try:
            triggered = await paper_engine.check_exits(positions)
            if not triggered:
                continue
            [acct] = await db.select(
                "paper_accounts", {"user_id": f"eq.{user_id}"}
            ) or [None]
            if acct is None:
                continue
            current = list(positions)
            for trig in triggered:
                pos = next(
                    (p for p in current if p.get("id") == trig.get("id")), None
                )
                if pos is None:
                    continue
                close_side = "sell" if pos["side"] == "long" else "buy"
                result = await paper_engine.place_order(
                    user_id=user_id,
                    market=str(pos["market"]),
                    symbol=str(pos["symbol"]),
                    side=close_side,
                    quantity=float(pos["quantity"]),
                    order_type="market",
                    account_balance=float(acct["balance"]),
                    open_positions=current,
                    idempotency_key=f"auto:{pos['id']}:{int(time.time() // 30)}",
                    existing_keys=set(),
                )
                if not result.ok:
                    continue
                order = {
                    **result.order,
                    "created_at": now_iso,
                    "reason": trig.get("exit_reason"),
                }
                new_acct, new_positions = paper_engine.apply_fill(
                    account=acct, order=order, positions=current
                )
                await _insert_paper_order(order)
                # mark the position closed first so a later failure can never
                # re-trigger this exit on the next tick (double-close guard)
                try:
                    await _close_paper_position_row(pos, order)
                except Exception:
                    pass
                try:
                    await db.update(
                        "paper_accounts",
                        {"user_id": f"eq.{user_id}"},
                        {
                            "balance": new_acct["balance"],
                            "realized_pnl": new_acct["realized_pnl"],
                        },
                    )
                except Exception:
                    pass
                acct, current = new_acct, new_positions
                await notify(
                    "position",
                    f"Paper {trig.get('exit_reason')}: {pos['symbol']} @ {order['price']}",
                    order,
                    user_id,
                )
        except Exception:
            continue  # keep the loop alive through transient errors

    # ---- resting limit orders: fill when crossed, expire when due ---------
    resting = await db.select(
        "paper_orders", {"status": "in.(open,pending)"}, limit=200
    )
    for row in resting:
        try:
            resolved = await paper_engine.check_open_orders([row])
        except Exception:
            continue
        for res in resolved:
            user_id = str(res.get("user_id") or "")
            if not user_id:
                continue
            guard = {"id": f"eq.{res['id']}", "status": f"eq.{row.get('status')}"}
            if res.get("action") == "expire":
                try:
                    await _update_paper_order(
                        guard, {"status": "expired", "reason": "expired"}
                    )
                except Exception:
                    pass
                continue
            try:
                [acct] = await db.select(
                    "paper_accounts", {"user_id": f"eq.{user_id}"}
                ) or [None]
                if acct is None:
                    continue
                positions = await db.select(
                    "paper_positions",
                    {"user_id": f"eq.{user_id}", "closed_at": "is.null"},
                )
                fill_px = float(res["fill_price"])
                order = {
                    **res,
                    "status": "filled",
                    "price": fill_px,
                    "commission": paper_engine.commission(
                        float(res["quantity"]) * fill_px
                    ),
                    "slippage_applied": 0.0,
                    "created_at": now_iso,
                }
                new_acct, new_positions = paper_engine.apply_fill(
                    account=acct, order=order, positions=positions
                )
                await _update_paper_order(guard, _pick(order, _ORDER_COLS))
                await db.update(
                    "paper_accounts",
                    {"user_id": f"eq.{user_id}"},
                    {
                        "balance": new_acct["balance"],
                        "realized_pnl": new_acct["realized_pnl"],
                    },
                )
                for p in new_positions:
                    if p.get("id"):
                        try:
                            await _upsert_paper_position(p)
                        except Exception:
                            pass
                await notify(
                    "position",
                    f"Paper limit filled: {res['symbol']} @ {fill_px}",
                    order,
                    user_id,
                )
            except Exception:
                continue


async def _intel_monitor() -> None:
    """Continuous reassessment: track live watches against stop/targets."""
    for run_id, w in list(_intel_watch.items()):
        if w.get("status") != "active":
            continue
        try:
            q = await md_service.quote(Market(w["market"]), w["symbol"])
        except Exception:
            continue
        price = getattr(q, "last", None)
        if not price:
            continue
        decision = {
            "action": "BUY" if w.get("side") == "long" else "SELL",
            "entry_zone": w.get("entry_zone"),
            "stop_loss": w.get("stop"),
            "targets": w.get("targets") or [],
        }
        res = evaluate_outcome(decision, float(price))
        w["last_price"] = price
        w["last_outcome"] = res
        if res["status"] in ("invalidated", "target_hit"):
            w["status"] = "closed"
            w["closed_at"] = int(time.time())
            outcome = {
                "id": str(uuid.uuid4()),
                "run_id": run_id,
                "user_id": w.get("user_id"),
                "market": w["market"],
                "symbol": w["symbol"],
                "timeframe": w.get("timeframe"),
                "status": res["status"],
                "pnl_pct": res["pnl_pct"],
            }
            _intel_outcomes.append(outcome)
            if len(_intel_outcomes) > 200:
                del _intel_outcomes[:100]
            if db.configured:
                try:
                    await db.insert("intel_outcomes", outcome)
                except Exception:
                    pass


def _check_mt5_bridge(request: Request | None) -> None:
    """Optional shared-token gate for the local MT5 bridge."""
    token = os.environ.get("MT5_BRIDGE_TOKEN") or ""
    if not token:
        return
    supplied = request.headers.get("x-mt5-bridge-token") if request is not None else None
    if supplied != token:
        raise HTTPException(status_code=403, detail="invalid MT5 bridge token")


async def _mt5_sweep() -> None:
    """Expire stale MT5 signals and invalidate those whose stop was crossed.

    Read-only: it never places, modifies or closes any order.
    """
    prices: dict[str, float] = {}
    active = mt5_signals.active_all()
    if mt5_bridge.available:
        seen: set[str] = set()
        for s in active[:8]:
            sym = s["instrument"]
            if sym in seen:
                continue
            seen.add(sym)
            try:
                q = await mt5_bridge.quote(sym)
                prices[sym] = (float(q["bid"]) + float(q["ask"])) / 2.0
            except Exception:
                continue
    changed = mt5_signals.sweep(int(time.time()), prices)
    if changed and db.configured:
        for s in changed:
            try:
                await db.insert(
                    "mt5_signal_events",
                    {
                        "id": str(uuid.uuid4()),
                        "user_id": s.get("user_id"),
                        "signal_id": s["id"],
                        "event": s["status"],
                        "payload": {
                            "price": s.get("invalidated_price"),
                            "expires_at": s.get("expires_at"),
                        },
                    },
                )
            except Exception:
                pass


async def _alerts_loop() -> None:
    while True:
        await asyncio.sleep(30)
        try:
            await _mt5_sweep()
        except Exception:
            pass
        if not db.configured:
            continue
        try:
            await _check_alerts()
        except Exception:
            pass  # keep the loop alive through transient provider/db errors
        try:
            await _check_paper_automation()
        except Exception:
            pass
        try:
            await _intel_monitor()
        except Exception:
            pass


app = FastAPI(
    title="QUONTRA API",
    version="0.1.0",
    description="AI-powered multi-market trading intelligence platform.",
    lifespan=lifespan,
)

_cors_origins = [
    o.strip() for o in get_settings().cors_origins.split(",") if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# simple in-process rate limiting (per IP, sliding window)
_rate: dict[str, list[float]] = {}
RATE_LIMIT = 120  # requests
RATE_WINDOW = 60.0


def check_rate(request: Request) -> None:
    # Behind Render's proxy request.client.host is the proxy itself — key on the
    # last X-Forwarded-For hop (appended by the trusted proxy) so each real
    # client gets its own bucket and spoofed headers cannot bypass the limit.
    xff = request.headers.get("x-forwarded-for")
    if xff:
        ip = xff.split(",")[-1].strip() or "unknown"
    elif request.client:
        ip = request.client.host
    else:
        ip = "unknown"
    now = time.time()
    hits = [t for t in _rate.get(ip, []) if now - t < RATE_WINDOW]
    if len(hits) >= RATE_LIMIT:
        raise HTTPException(status_code=429, detail="Rate limit exceeded")
    hits.append(now)
    _rate[ip] = hits
    if len(_rate) > 10_000:
        cutoff = now - RATE_WINDOW
        for stale in [k for k, v in _rate.items() if not v or v[-1] < cutoff]:
            _rate.pop(stale, None)


# ------------------------------------------------------------------- models
class AnalyzeRequest(BaseModel):
    market: str
    symbol: str = Field(min_length=1, max_length=40)
    strategy: str = Field(min_length=1, max_length=40)
    timeframe: str = "1h"
    params: dict[str, Any] = Field(default_factory=dict)
    htf_timeframes: list[str] = Field(default_factory=lambda: ["4h", "1D"])
    existing_position: str | None = None
    include_mtf: bool = True
    explain: bool = True


class ExplainRequest(BaseModel):
    signal: dict[str, Any]
    context: dict[str, Any] = Field(default_factory=dict)


class BacktestRequest(BaseModel):
    market: str
    symbol: str
    strategy: str
    timeframe: str = "1h"
    params: dict[str, Any] = Field(default_factory=dict)
    commission_bps: float = 5.0
    slippage_bps: float = 2.0
    spread_bps: float = 1.0
    risk_per_trade_pct: float = 1.0
    starting_equity: float = 10_000.0
    bars: int = Field(default=2000, ge=500, le=20_000)
    min_confidence: int = 0
    fixed_target_r: float | None = Field(default=None, gt=0, le=20)
    regime_ema: int | None = Field(default=None, ge=2, le=2000)


class PortfolioLeg(BaseModel):
    market: str
    symbol: str


class PortfolioBacktestRequest(BaseModel):
    legs: list[PortfolioLeg] = Field(min_length=2, max_length=10)
    strategy: str
    timeframe: str = "1h"
    params: dict[str, Any] = Field(default_factory=dict)
    commission_bps: float = 5.0
    slippage_bps: float = 2.0
    spread_bps: float = 1.0
    risk_per_trade_pct: float = 1.0
    starting_equity: float = 10_000.0
    bars: int = Field(default=2000, ge=500, le=20_000)
    min_confidence: int = 0
    fixed_target_r: float | None = Field(default=None, gt=0, le=20)
    regime_ema: int | None = Field(default=None, ge=2, le=2000)


class NlScreenRequest(BaseModel):
    query: str = Field(min_length=1, max_length=300)
    market: str | None = None
    limit: int = Field(default=50, ge=1, le=60)


class IntelAnalyzeRequest(BaseModel):
    market: str
    symbol: str
    timeframe: str = "1h"
    goal: str = Field(default="", max_length=500)


class IntelExecuteRequest(BaseModel):
    market: str
    symbol: str
    side: str
    quantity: float = Field(gt=0)
    order_type: str = "market"
    price: float | None = None
    stop_loss: float | None = None
    take_profit: float | None = None


class Mt5AnalyzeRequest(BaseModel):
    symbol: str = Field(min_length=1, max_length=64)
    timeframe: str = "1h"
    strategy: str | None = None


class Mt5ExecuteConfirmRequest(BaseModel):
    entry_price: float | None = Field(default=None, gt=0)
    note: str = Field(default="", max_length=300)


class Mt5ResultRequest(BaseModel):
    entry_price: float = Field(gt=0)
    exit_price: float = Field(gt=0)
    exit_reason: str = Field(default="manual", max_length=200)


class PaperOrderRequest(BaseModel):
    market: str
    symbol: str
    side: str
    quantity: float | None = None
    order_type: str = "market"
    price: float | None = None
    stop_loss: float | None = None
    take_profit: float | None = None
    risk_pct: float = 1.0
    idempotency_key: str | None = None
    expires_at: str | None = None


class MonitorRequest(BaseModel):
    market: str
    symbol: str
    strategy: str
    timeframe: str = "1h"
    params: dict[str, Any] = Field(default_factory=dict)


class NotificationPrefs(BaseModel):
    kind: str
    enabled: bool
    min_confidence: int = 0


class ChannelsPrefs(BaseModel):
    telegram_enabled: bool = False
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    webhook_enabled: bool = False
    webhook_url: str = ""


# ------------------------------------------------------------------- routes
@app.get("/health")
async def health() -> dict[str, Any]:
    crypto_status = "unknown"
    try:
        st = await md_service.status(Market.CRYPTO)
        crypto_status = st.description
    except Exception as exc:
        crypto_status = f"error: {exc}"
    return {
        "status": "ok",
        "services": {
            "market_data": "ok",
            "hyperliquid": crypto_status,
            "india_provider": getattr(
                md_service.adapter(Market.INDIA), "provider", ""
            )
            or "not configured",
            "forex_provider": getattr(
                md_service.adapter(Market.FOREX), "provider", ""
            )
            or "not configured",
            "indices_provider": getattr(
                md_service.adapter(Market.INDICES), "provider", ""
            )
            or "not configured",
            "ai_provider": settings.ai_provider if settings.ai_api_key else "not configured (template explanations)",
            "database": "connected" if db.configured else "not configured",
            "monitor_targets": len(monitor.targets),
        },
        "time": time.time(),
    }


@app.get("/api/markets/{market}/instruments")
async def get_instruments(market: str, request: Request) -> dict[str, Any]:
    check_rate(request)
    try:
        items = await md_service.instruments(market)
    except DataNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except MarketDataError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return {
        "market": market,
        "count": len(items),
        "instruments": [i.to_dict() for i in items],
    }


@app.get("/api/markets/{market}/status")
async def market_status(market: str, request: Request) -> dict[str, Any]:
    check_rate(request)
    try:
        return (await md_service.status(market)).to_dict()
    except MarketDataError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@app.get("/api/markets/{market}/candles")
async def get_candles(
    market: str,
    symbol: str = Query(min_length=1),
    tf: str = Query(default="1h"),
    limit: int = Query(default=300, ge=10, le=5000),
    end_time: int | None = Query(
        default=None,
        ge=0,
        description="Unix seconds — return candles strictly before this time (history paging)",
    ),
    request: Request = None,
) -> dict[str, Any]:
    check_rate(request)
    if tf not in TIMEFRAME_SECONDS:
        raise HTTPException(status_code=400, detail=f"Unsupported timeframe: {tf}")
    try:
        candles = await md_service.candles(
            market, symbol, tf, limit=limit, end_time=end_time
        )
    except DataNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except MarketDataError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return {
        "market": market,
        "symbol": symbol,
        "timeframe": tf,
        "count": len(candles),
        "source": getattr(md_service.adapter(market), "__class__", type("x", (), {})).__name__,
        "latest_time": candles[-1].time if candles else None,
        "server_time": int(time.time()),
        "candles": [c.to_dict() for c in candles],
    }


@app.get("/api/markets/{market}/quote")
async def get_quote(market: str, symbol: str = Query(min_length=1), request: Request = None) -> dict[str, Any]:
    check_rate(request)
    try:
        q = await md_service.quote(market, symbol)
    except DataNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except MarketDataError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return q.to_dict()


@app.get("/api/strategies")
async def strategies(
    request: Request,
    market: str | None = None,
    symbol: str | None = None,
) -> dict[str, Any]:
    check_rate(request)
    return {
        "count": len(list_strategies(market, symbol)),
        "categories": CATEGORIES,
        "strategies": list_strategies(market, symbol),
        "market_recommended": market_recommended(market, symbol),
    }


@app.post("/api/analyze")
async def analyze(
    body: AnalyzeRequest,
    request: Request,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    try:
        result = await engine.analyze(
            body.market,
            body.symbol,
            body.strategy,
            body.timeframe,
            params=body.params,
            htf_timeframes=body.htf_timeframes,
            existing_position=body.existing_position,
            include_mtf=body.include_mtf,
        )
    except DataNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except MarketDataError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    signal = result.signal
    signal["user_id"] = user.id
    # HOLD with no position must surface as NO TRADE
    signal["direction"] = position_management_view(
        signal["direction"], body.existing_position is not None
    )
    signal["id"] = str(uuid.uuid4())

    from quontra_api.ai_explainer import explain_signal

    ai = await explain_signal(signal, result.signal.get("context"))
    signal["ai_explanation"] = ai["explanation"]
    signal["ai_source"] = ai["source"]

    # persist and record for history
    try:
        await persist_signal(signal)
    except Exception as exc:
        signal["persist_warning"] = str(exc)

    return {
        "signal": signal,
        "timeframe_analysis": result.timeframe_analysis,
        "conflicts": result.conflicts,
        "data_freshness_ms": result.data_freshness_ms,
        "market_status": result.market_status,
        "generated_at": result.generated_at,
    }


@app.post("/api/ai/explain")
async def ai_explain(
    body: ExplainRequest,
    request: Request,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    from quontra_api.ai_explainer import explain_signal

    return await explain_signal(body.signal, body.context)


@app.post("/api/backtest")
async def run_backtest(
    body: BacktestRequest,
    request: Request,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    cfg = BacktestConfig(
        commission_bps=body.commission_bps,
        slippage_bps=body.slippage_bps,
        spread_bps=body.spread_bps,
        risk_per_trade_pct=body.risk_per_trade_pct,
        starting_equity=body.starting_equity,
        min_confidence=body.min_confidence,
        fixed_target_r=body.fixed_target_r,
        regime_ema=body.regime_ema,
    )
    try:
        result = await backtester.run(
            body.market,
            body.symbol,
            body.strategy,
            body.timeframe,
            params=body.params,
            config=cfg,
            bars=body.bars,
        )
    except DataNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except MarketDataError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    out = result.to_dict()
    if db.configured:
        try:
            await db.insert(
                "backtest_runs",
                {
                    "id": str(uuid.uuid4()),
                    "user_id": user.id,
                    "market": body.market,
                    "symbol": body.symbol,
                    "strategy_key": body.strategy,
                    "timeframe": body.timeframe,
                    "params": body.params,
                    "result": out,
                },
            )
        except Exception as exc:
            out["persist_warning"] = str(exc)
    return out


@app.post("/api/backtest/portfolio")
async def run_portfolio_backtest(
    body: PortfolioBacktestRequest,
    request: Request,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    cfg = BacktestConfig(
        commission_bps=body.commission_bps,
        slippage_bps=body.slippage_bps,
        spread_bps=body.spread_bps,
        risk_per_trade_pct=body.risk_per_trade_pct,
        starting_equity=body.starting_equity,
        min_confidence=body.min_confidence,
        fixed_target_r=body.fixed_target_r,
        regime_ema=body.regime_ema,
    )
    legs = [{"market": leg.market, "symbol": leg.symbol} for leg in body.legs]
    try:
        out = await run_portfolio(
            backtester,
            legs,
            body.strategy,
            body.timeframe,
            params=body.params,
            config=cfg,
            bars=body.bars,
        )
    except DataNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except MarketDataError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    if db.configured:
        try:
            await db.insert(
                "backtest_runs",
                {
                    "id": str(uuid.uuid4()),
                    "user_id": user.id,
                    "market": "+".join(sorted({leg["market"] for leg in legs})),
                    "symbol": "+".join(leg["symbol"] for leg in legs),
                    "strategy_key": body.strategy,
                    "timeframe": body.timeframe,
                    "params": body.params,
                    "result": out,
                },
            )
        except Exception as exc:
            out["persist_warning"] = str(exc)
    return out


# ------------------------------------------------------------ paper trading
async def _load_paper_state(user_id: str) -> tuple[dict, list, list, set]:
    if not db.configured:
        raise HTTPException(
            status_code=503,
            detail="Paper trading requires a configured database (Supabase).",
        )
    [acct] = await db.select("paper_accounts", {"user_id": f"eq.{user_id}"}) or [None]
    if acct is None:
        acct = {
            "user_id": user_id,
            "balance": settings.paper_starting_balance,
            "starting_balance": settings.paper_starting_balance,
            "realized_pnl": 0,
        }
        await db.insert("paper_accounts", acct)
    positions = await db.select(
        "paper_positions",
        {"user_id": f"eq.{user_id}", "closed_at": "is.null"},
    )
    orders = await db.select(
        "paper_orders", {"user_id": f"eq.{user_id}"}, order="created_at.desc", limit=100
    )
    keys = {o["idempotency_key"] for o in orders if o.get("idempotency_key")}
    return acct, positions, orders, keys


@app.get("/api/paper/account")
async def paper_account(
    user: AuthUser = Depends(get_current_user), request: Request = None
) -> dict[str, Any]:
    check_rate(request)
    acct, positions, orders, _ = await _load_paper_state(user.id)
    # live mark-to-market
    equity = float(acct["balance"])
    live_positions = []
    for p in positions:
        try:
            q = await md_service.quote(p["market"], p["symbol"])
            px = q.last
        except (MarketDataError, DataNotConfigured):
            px = float(p["entry_price"])
        u_pnl = paper_engine.unrealized(p, px)
        equity += u_pnl
        live_positions.append(
            {**p, "current_price": px, "unrealized_pnl": round(u_pnl, 6)}
        )
    margin_used = round(paper_engine.held_margin(positions), 6)
    return {
        "balance": acct["balance"],
        "starting_balance": acct.get("starting_balance", settings.paper_starting_balance),
        "realized_pnl": acct.get("realized_pnl", 0),
        "equity": round(equity, 6),
        "margin_used": margin_used,
        "available_balance": round(float(acct["balance"]) - margin_used, 6),
        "commission_bps": paper_engine.commission_bps,
        "slippage_bps": paper_engine.slippage_bps,
        "open_positions": live_positions,
        "orders": orders,
        "is_virtual": True,
    }


@app.post("/api/paper/orders")
async def paper_order(
    body: PaperOrderRequest,
    user: AuthUser = Depends(get_current_user),
    request: Request = None,
) -> dict[str, Any]:
    check_rate(request)
    acct, positions, _, keys = await _load_paper_state(user.id)
    idem = body.idempotency_key or str(uuid.uuid4())

    result = await paper_engine.place_order(
        user_id=user.id,
        market=body.market,
        symbol=body.symbol,
        side=body.side,
        quantity=body.quantity,
        order_type=body.order_type,
        price=body.price,
        stop_loss=body.stop_loss,
        take_profit=body.take_profit,
        risk_pct=body.risk_pct,
        account_balance=float(acct["balance"]),
        open_positions=positions,
        idempotency_key=idem,
        existing_keys=keys,
        expires_at=body.expires_at,
    )
    if not result.ok:
        raise HTTPException(status_code=400, detail=result.error)

    order = {**result.order, "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}

    # resting limit order: persisted as-is, filled later by _check_paper_automation
    if order.get("status") == "open":
        try:
            await _insert_paper_order(order)
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"persistence failed: {exc}")
        return {"order": order, "account_balance": float(acct["balance"])}

    try:
        new_acct, new_positions = paper_engine.apply_fill(
            account=acct, order=order, positions=positions
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    try:
        await _insert_paper_order(order)
        await db.update(
            "paper_accounts",
            {"user_id": f"eq.{user.id}"},
            {"balance": new_acct["balance"], "realized_pnl": new_acct["realized_pnl"]},
        )
        # replace open positions for this user
        for p in new_positions:
            if p.get("id"):
                try:
                    await _upsert_paper_position(p)
                except Exception:
                    pass
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"persistence failed: {exc}")

    await notify("position", f"Paper {body.side} filled: {body.symbol}", order, user.id)
    return {"order": order, "account_balance": new_acct["balance"]}


@app.post("/api/paper/positions/{position_id}/close")
async def close_position(
    position_id: str,
    user: AuthUser = Depends(get_current_user),
    request: Request = None,
) -> dict[str, Any]:
    check_rate(request)
    acct, positions, _, _ = await _load_paper_state(user.id)
    pos = next((p for p in positions if p["id"] == position_id), None)
    if pos is None:
        raise HTTPException(status_code=404, detail="Position not found")
    side = "sell" if pos["side"] == "long" else "buy"
    idem = f"close:{position_id}:{int(time.time() // 30)}"
    result = await paper_engine.place_order(
        user_id=user.id,
        market=pos["market"],
        symbol=pos["symbol"],
        side=side,
        quantity=float(pos["quantity"]),
        order_type="market",
        account_balance=float(acct["balance"]),
        open_positions=[pos],
        idempotency_key=idem,
        existing_keys=set(),
    )
    if not result.ok:
        raise HTTPException(status_code=400, detail=result.error)
    order = {**result.order, "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    new_acct, new_positions = paper_engine.apply_fill(
        account=acct, order=order, positions=[pos]
    )
    await _insert_paper_order(order)
    await db.update(
        "paper_accounts",
        {"user_id": f"eq.{user.id}"},
        {"balance": new_acct["balance"], "realized_pnl": new_acct["realized_pnl"]},
    )
    # apply_fill mutates `pos` with this position's net P&L (not the account total)
    await _close_paper_position_row(pos, order)
    await notify("position", f"Paper position closed: {pos['symbol']}", order, user.id)
    return {"order": order, "account_balance": new_acct["balance"]}


@app.get("/api/paper/performance")
async def paper_performance(
    user: AuthUser = Depends(get_current_user), request: Request = None
) -> dict[str, Any]:
    check_rate(request)
    closed = await db.select(
        "paper_positions",
        {"user_id": f"eq.{user.id}", "closed_at": "not.is.null"},
        order="closed_at.desc",
        limit=500,
    )
    result = paper_engine.performance(closed)
    # oldest-first stream of closes so clients can build a real equity curve
    # and compute today's realized P&L without another round trip
    result["closed_positions"] = [
        {"closed_at": p.get("closed_at"), "realized_pnl": float(p.get("realized_pnl") or 0)}
        for p in sorted(closed, key=lambda p: str(p.get("closed_at") or ""))
    ]
    return result


@app.post("/api/paper/reset")
async def paper_reset(user: AuthUser = Depends(get_current_user)) -> dict[str, Any]:
    await db.delete("paper_positions", {"user_id": f"eq.{user.id}"})
    await db.delete("paper_orders", {"user_id": f"eq.{user.id}"})
    await db.update(
        "paper_accounts",
        {"user_id": f"eq.{user.id}"},
        {
            "balance": settings.paper_starting_balance,
            "realized_pnl": 0,
            "starting_balance": settings.paper_starting_balance,
        },
    )
    return {"status": "reset", "balance": settings.paper_starting_balance}


# ----------------------------------------------------------------- signals
@app.get("/api/signals")
async def get_signals(
    status: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    user: AuthUser = Depends(get_current_user),
    request: Request = None,
) -> dict[str, Any]:
    check_rate(request)
    params = {"user_id": f"eq.{user.id}"}
    if status:
        params["status"] = f"eq.{status}"
    rows = await db.select("signals", params, order="created_at.desc", limit=limit)
    return {"count": len(rows), "signals": rows}


@app.post("/api/signals/monitor")
async def start_monitor(
    body: MonitorRequest,
    user: AuthUser = Depends(get_current_user),
    request: Request = None,
) -> dict[str, Any]:
    check_rate(request)
    t = WatchTarget(
        user_id=user.id,
        market=body.market,
        symbol=body.symbol,
        strategy_key=body.strategy,
        timeframe=body.timeframe,
        params=body.params,
    )
    monitor.add_target(t)
    if db.configured:
        try:
            await db.upsert(
                "monitor_targets",
                {
                    "user_id": user.id,
                    "market": body.market,
                    "symbol": body.symbol,
                    "strategy_key": body.strategy,
                    "timeframe": body.timeframe,
                    "params": body.params,
                },
                on_conflict="user_id,market,symbol,strategy_key,timeframe",
            )
        except Exception:
            pass  # still monitored in-memory; row is retried on next start
    return {"status": "monitoring", "key": t.key, "target": t.__dict__ | {"params": body.params}}


@app.delete("/api/signals/monitor")
async def stop_monitor(
    key: str = Query(), user: AuthUser = Depends(get_current_user)
) -> dict[str, Any]:
    t = monitor.targets.get(key)
    if t is None or t.user_id != user.id:
        raise HTTPException(status_code=404, detail="Monitor target not found")
    monitor.remove_target(key)
    if db.configured:
        try:
            await db.delete(
                "monitor_targets",
                {
                    "user_id": f"eq.{t.user_id}",
                    "market": f"eq.{t.market}",
                    "symbol": f"eq.{t.symbol}",
                    "strategy_key": f"eq.{t.strategy_key}",
                    "timeframe": f"eq.{t.timeframe}",
                },
            )
        except Exception:
            pass
    return {"status": "stopped", "key": key}


@app.get("/api/signals/monitor")
async def monitor_status(user: AuthUser = Depends(get_current_user)) -> dict[str, Any]:
    targets = [s for s in monitor.status() if any(
        t.user_id == user.id and t.key == s["key"] for t in monitor.targets.values()
    )]
    return {"targets": targets}


@app.post("/api/signals/{signal_id}/status")
async def update_signal_status(
    signal_id: str,
    status: str = Query(pattern="^(active|triggered|invalidated|expired)$"),
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    await db.update(
        "signals",
        {"id": f"eq.{signal_id}", "user_id": f"eq.{user.id}"},
        {"status": status},
    )
    return {"id": signal_id, "status": status}


# ----------------------------------------------------------- notifications
@app.get("/api/notifications")
async def get_notifications(
    limit: int = Query(default=50, ge=1, le=200),
    since: int | None = Query(
        default=None,
        ge=0,
        description="Unix milliseconds — only events strictly after this time (polling)",
    ),
    user: AuthUser = Depends(get_current_user),
    request: Request = None,
) -> dict[str, Any]:
    check_rate(request)
    params: dict[str, str] = {"user_id": f"eq.{user.id}"}
    if since:
        iso = datetime.fromtimestamp(since / 1000, tz=timezone.utc).isoformat()
        params["created_at"] = f"gt.{iso}"
    rows = await db.select(
        "notification_events",
        params,
        order="created_at.desc",
        limit=limit,
    )
    return {"count": len(rows), "notifications": rows}


@app.post("/api/notifications/settings")
async def save_notification_prefs(
    prefs: list[NotificationPrefs],
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    [profile] = await db.select("profiles", {"id": f"eq.{user.id}"}) or [None]
    current = (profile or {}).get("preferences") or {}
    channels = current.get("notifications", {})
    for p in prefs:
        channels[p.kind] = {"enabled": p.enabled, "min_confidence": p.min_confidence}
    current["notifications"] = channels
    await db.update("profiles", {"id": f"eq.{user.id}"}, {"preferences": current})
    return {"preferences": current}


def _channels_view(ch: dict[str, Any]) -> dict[str, Any]:
    tg = ch.get("telegram") or {}
    wh = ch.get("webhook") or {}
    return {
        "telegram": {
            "enabled": bool(tg.get("enabled")),
            "chat_id": str(tg.get("chat_id") or ""),
            "has_token": bool(tg.get("bot_token")),
        },
        "webhook": {
            "enabled": bool(wh.get("enabled")),
            "url": str(wh.get("url") or ""),
        },
    }


async def _load_channels_prefs(user_id: str) -> dict[str, Any]:
    [profile] = await db.select("profiles", {"id": f"eq.{user_id}"}) or [None]
    return ((profile or {}).get("preferences") or {})


@app.get("/api/notifications/channels")
async def get_notification_channels(
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    prefs = await _load_channels_prefs(user.id)
    return _channels_view(prefs.get("channels") or {})


@app.post("/api/notifications/channels")
async def save_notification_channels(
    body: ChannelsPrefs,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    prefs = await _load_channels_prefs(user.id)
    ch = prefs.get("channels") or {}
    tg = dict(ch.get("telegram") or {})
    wh = dict(ch.get("webhook") or {})
    tg["enabled"] = body.telegram_enabled
    tg["chat_id"] = body.telegram_chat_id.strip()
    if body.telegram_bot_token.strip():
        tg["bot_token"] = body.telegram_bot_token.strip()
    wh["enabled"] = body.webhook_enabled
    wh["url"] = body.webhook_url.strip()
    ch["telegram"] = tg
    ch["webhook"] = wh
    prefs["channels"] = ch
    await db.update("profiles", {"id": f"eq.{user.id}"}, {"preferences": prefs})
    return _channels_view(ch)


@app.post("/api/notifications/channels/test")
async def test_notification_channels(
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    prefs = await _load_channels_prefs(user.id)
    delivered = await deliver_external(
        prefs,
        "test",
        "Test alert",
        {"message": "QUONTRA notification channels are working."},
    )
    if not delivered:
        raise HTTPException(
            status_code=400,
            detail="No channel enabled — configure Telegram or a webhook first.",
        )
    return {"delivered": delivered}


# price alerts
# - CRUD endpoints + activity_feed insert on signal creation are in main.py above.


# ============================================================
# price alerts
#- ============================================================
@app.get("/api/alerts")
async def get_alerts(user: AuthUser = Depends(get_current_user)) -> dict[str, Any]:
    rows = await db.select(
        "price_alerts",
        {"user_id": f"eq.{user.id}"},
        order="created_at.desc",
    )
    return {"count": len(rows), "alerts": rows}


@app.post("/api/alerts")
async def create_alert(
    body: dict[str, Any],
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    market = body.get("market")
    symbol = body.get("symbol")
    condition = body.get("condition")
    price = body.get("price")
    note = body.get("note", "")
    if not market or not symbol or not condition:
        raise HTTPException(status_code=400, detail="market, symbol, condition required")
    try:
        spec = get_spec(str(condition))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if spec.threshold == "none":
        value = 0.0
    else:
        if price is None:
            raise HTTPException(status_code=400, detail="price required for this condition")
        try:
            value = float(price)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="price must be a number")
    params = body.get("params") or {}
    if not isinstance(params, dict):
        raise HTTPException(status_code=400, detail="params must be an object")
    try:
        cooldown = int(body.get("cooldown_minutes") or 60)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="cooldown_minutes must be an integer")
    row = {
        "id": str(uuid.uuid4()),
        "user_id": user.id,
        "market": market,
        "symbol": symbol,
        "condition": spec.key,
        "price": value,
        "note": note,
        "status": "active",
        "params": params,
        "cooldown_minutes": max(1, min(cooldown, 10_080)),
    }

    async def _insert_or_map() -> None:
        try:
            await db.insert("price_alerts", row)
        except RuntimeError as exc:
            msg = str(exc)
            if "check constr" in msg.lower() or "23514" in msg:
                # pre-0006 CHECK only allows above/below
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Condition '{spec.key}' requires migration "
                        "0006_alerts_v2 (run it in the Supabase SQL editor); "
                        "until then only 'above' and 'below' are supported."
                    ),
                )
            if "column" not in msg.lower():
                raise
            # migration 0006_alerts_v2 pending — persist the legacy shape
            legacy = {k: v for k, v in row.items() if k in ALERT_LEGACY_COLS}
            try:
                await db.insert("price_alerts", legacy)
            except RuntimeError as exc2:
                msg2 = str(exc2)
                if "check constr" in msg2.lower() or "23514" in msg2:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            f"Condition '{spec.key}' requires migration "
                            "0006_alerts_v2 (run it in the Supabase SQL editor); "
                            "until then only 'above' and 'below' are supported."
                        ),
                    )
                raise

    await _insert_or_map()
    return {"id": row["id"], "status": "active", "condition": spec.key}


@app.delete("/api/alerts/{alert_id}")
async def delete_alert(
    alert_id: str,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    await db.delete(
        "price_alerts",
        {"id": f"eq.{alert_id}", "user_id": f"eq.{user.id}"},
    )
    return {"deleted": True}


# ============================================================
#- live activity feed
#- ============================================================
@app.get("/api/feed")
async def get_activity_feed(limit: int = Query(default=30, ge=1, le=200)) -> dict[str, Any]:
    rows = await db.select(
        "activity_feed",
        {},
        order="created_at.desc",
        limit=limit,
    )
    return {"count": len(rows), "feed": rows}


# ============================================================
#- paper leaderboard (aggregate by realized PnL / ROI)
#- ============================================================
@app.get("/api/leaderboard")
async def get_leaderboard(limit: int = Query(default=20, ge=1, le=100)) -> dict[str, Any]:
    # paper_accounts has user_id, balance, starting_balance, realized_pnl
    # profiles has display_name
    users = await db.select(
        "paper_accounts",
        {},
        order="updated_at.desc",
        limit=limit * 2,  # pull extra to rank
    )
    # enrich with profiles display_name
    enriched = []
    for row in users:
        [profile] = await db.select(
            "profiles",
            {"id": f"eq.{row['user_id']}"},
        ) or [None]
        dn = (profile or {}).get("display_name", "Unknown")
        equity = float(row.get("balance", 0)) + float(row.get("realized_pnl", 0))
        starting = float(row.get("starting_balance", 100000))
        roi = (equity - starting) / starting * 100 if starting else 0.0
        realized = float(row.get("realized_pnl", 0))
        # compute win rate from closed positions
        closed = await db.select(
            "paper_positions",
            {"user_id": f"eq.{row['user_id']}", "closed_at": "not.is.null"},
        )
        won = sum(1 for c in closed if float(c.get("realized_pnl", 0)) > 0)
        lost = sum(1 for c in closed if float(c.get("realized_pnl", 0)) <= 0)
        total = won + lost
        wr = (won / total * 100) if total else None
        enriched.append(
            {
                "user_id": row["user_id"],
                "display_name": dn,
                "equity": round(equity, 2),
                "starting_balance": starting,
                "roi": round(roi, 2),
                "total_trades": total,
                "win_rate": round(wr, 1) if wr is not None else None,
                "realized_pnl": round(realized, 2),
            }
        )
    # sort by roi desc, then total trades desc
    enriched.sort(key=lambda r: (r["roi"] or -1e9), reverse=True)
    # add rank
    for i, r in enumerate(enriched[:limit], 1):
        r["rank"] = i
    # also include current user if not in top list
    user_id = user.id
    user_exists = any(r["user_id"] == user_id for r in enriched)
    if not user_exists:
        [up] = await db.select("profiles", {"id": f"eq.{user_id}"}) or [None]
        uname = (up or {}).get("display_name", "You")
        uequity = 100000.0  # default paper start
        urealized = 0.0
        # get user's paper positions closed
        uclosed = await db.select(
            "paper_positions",
            {"user_id": f"eq.{user_id}", "closed_at": "not.is.null"},
        )
        uwon = sum(1 for c in uclosed if float(c.get("realized_pnl", 0)) > 0)
        ulost = sum(1 for c in uclosed if float(c.get("realized_pnl", 0)) <= 0)
        utotal = uwon + ulost
        uroi = (uequity - 100000) / 100000 * 100 if 100000 else 0.0
        uwr = (uwon / utotal * 100) if utotal else None
        enriched.append(
            {
                "user_id": user_id,
                "display_name": uname,
                "equity": round(uequity, 2),
                "starting_balance": 100000.0,
                "roi": round(uroi, 2),
                "total_trades": utotal,
                "win_rate": round(uwr, 1) if uwr is not None else None,
                "realized_pnl": round(urealized, 2),
                "rank": "you",
            }
        )
    return {"count": len(enriched), "leaderboard": enriched}


# ============================================================
#- achievements / streaks
#- ============================================================
@app.get("/api/achievements")
async def get_achievements(user: AuthUser = Depends(get_current_user)) -> dict[str, Any]:
    [profile] = await db.select("profiles", {"id": f"eq.{user.id}"}) or [None]
    prefs = (profile or {}).get("preferences") or {}
    unlocked = prefs.get("achievements", {})
    # compute which ones to award
    new = []
    # count signals
    n_signals = len(await db.select("signals", {"user_id": f"eq.{user.id}"}))
    # count backtest runs
    n_backtests = len(await db.select("backtest_runs", {"user_id": f"eq.{user.id}"}))
    # paper closed positions
    n_closed = len(await db.select("paper_positions", {"user_id": f"eq.{user.id}", "closed_at": "not.is.null"}))
    won = sum(1 for c in await db.select("paper_positions", {"user_id": f"eq.{user.id}", "closed_at": "not.is.null"}) if float(c.get("realized_pnl", 0)) > 0)
    net_realized = sum(float(c.get("realized_pnl", 0)) for c in await db.select("paper_positions", {"user_id": f"eq.{user.id}", "closed_at": "not.is.null"}))
    balance = float((await db.select("paper_accounts", {"user_id": f"eq.{user.id}"}))[0].get("balance", 100000))
    starting = float((await db.select("paper_accounts", {"user_id": f"eq.{user.id}"}))[0].get("starting_balance", 100000))

    def already(key: str) -> bool:
        return key in unlocked

    # 1) first signal
    if not already("first_signal") and n_signals >= 1:
        prefs.setdefault("achievements", {})["first_signal"] = time.time()
        new.append("first signal")

    # 2) first backtest
    if not already("first_backtest") and n_backtests >= 1:
        prefs.setdefault("achievements", {})["first_backtest"] = time.time()
        new.append("first backtest")

    # 3) first paper trade
    if not already("first_paper_trade") and n_closed >= 1:
        prefs.setdefault("achievements", {})["first_paper_trade"] = time.time()
        new.append("first paper trade")

    # 4) 10 paper wins
    if not already("ten_wins") and won >= 10:
        prefs.setdefault("achievements", {})["ten_wins"] = time.time()
        new.append("10 winning trades")

    # 5) profitable paper (net > 0)
    if not already("profitable_paper") and net_realized > 0:
        prefs.setdefault("achievements", {})["profitable_paper"] = time.time()
        new.append("profitable paper")

    # 6) streak: last visit per day; stored in preferences streak_days array
    today = time.strftime("%Y-%m-%d")
    visit_days = prefs.get("streak_days", [])
    if today not in visit_days:
        visit_days.append(today)
        # keep only last 90 days
        visit_days = visit_days[-90:]
        prefs["streak_days"] = visit_days
        # compute streak: sort descending, count consecutive from most recent
        sorted_days = sorted(visit_days, reverse=True)
        streak = 0
        expected = time.time()
        for d in sorted_days:
            d_date = time.strftime("%Y-%m-%d", time.strptime(d, "%Y-%m-%d"))
            if d_date == time.strftime("%Y-%m-%d", time.localtime(expected - streak * 86400)):
                streak += 1
            else:
                break
        prefs["streak_days"] = visit_days
        if streak >= 7 and not already("seven_day_streak"):
            prefs.setdefault("achievements", {})["seven_day_streak"] = time.time()
            new.append("7-day streak")
        if streak >= 30 and not already("thirty_day_streak"):
            prefs.setdefault("achievements", {})["thirty_day_streak"] = time.time()
            new.append("30-day streak")
        # always update streak_days in profile
        await db.update("profiles", {"id": f"eq.{user.id}"}, {"preferences": prefs})
    else:
        # today already visited, just re-compute streak
        sorted_days = sorted(visit_days, reverse=True)
        streak = 0
        for d in sorted_days:
            d_date = time.strftime("%Y-%m-%d", time.strptime(d, "%Y-%m-%d"))
            if d_date == time.strftime("%Y-%m-%d", time.localtime(time.time() - streak * 86400)):
                streak += 1
            else:
                break
        if streak >= 7 and not already("seven_day_streak"):
            prefs.setdefault("achievements", {})["seven_day_streak"] = time.time()
            new.append("7-day streak")
        if streak >= 30 and not already("thirty_day_streak"):
            prefs.setdefault("achievements", {})["thirty_day_streak"] = time.time()
            new.append("30-day streak")

    # persist updated preferences
    if "achievements" in prefs or "streak_days" in prefs:
        await db.update("profiles", {"id": f"eq.{user.id}"}, {"preferences": prefs})

    return {
        "unlocked": list(unlocked.keys()) + new,
        "new": new,
        "streak_days": prefs.get("streak_days", []),
        "streak_count": streak if "streak" in dir() else 0,
    }


# ----------------------------------------------------------------- screener
_screener_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_SCREENER_TTL_S = 60


async def _screen_market(m: Market, limit: int) -> list[dict[str, Any]]:
    """Daily-OHLC rows for one market (shared 60s cache)."""
    cache_key = f"{m.value}:{limit}"
    cached = _screener_cache.get(cache_key)
    if cached and time.time() - cached[0] < _SCREENER_TTL_S:
        return cached[1]
    try:
        instruments = await md_service.instruments(m)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"instruments unavailable: {exc}")

    sem = asyncio.Semaphore(8)
    now = int(time.time())

    async def one(inst: Any) -> dict[str, Any] | None:
        async with sem:
            try:
                cs = await md_service.candles(m, inst.symbol, "1D", limit=2, end_time=now)
            except Exception:
                return None  # provider hiccup — row simply omitted
        if not cs:
            return None
        last = cs[-1]
        prev_close = cs[-2].close if len(cs) > 1 else None
        change = (
            (last.close - prev_close) / prev_close * 100.0 if prev_close else None
        )
        return {
            "symbol": inst.symbol,
            "display": inst.display,
            "last": last.close,
            "open": last.open,
            "high": last.high,
            "low": last.low,
            "change_pct": change,
            "volume": last.volume,
            "time": last.time,
        }

    results = await asyncio.gather(*(one(i) for i in instruments[:limit]))
    rows = [r for r in results if r is not None]
    _screener_cache[cache_key] = (time.time(), rows)
    if len(_screener_cache) > 12:
        for key in sorted(_screener_cache, key=lambda k: _screener_cache[k][0])[
            : len(_screener_cache) - 12
        ]:
            _screener_cache.pop(key, None)
    return rows


@app.get("/api/screener")
async def screener(
    market: str = Query(..., description="crypto | india | forex | indices"),
    limit: int = Query(default=40, ge=1, le=60),
    request: Request = None,
) -> dict[str, Any]:
    """Daily-OHLC screen for a market: last price, day change, range, volume.

    One daily candle per instrument (end_time=now → freshness checks skipped),
    fetched with bounded concurrency and cached for 60s.
    """
    check_rate(request)
    try:
        m = Market(market)
    except ValueError:
        raise HTTPException(
            status_code=400, detail="market must be crypto, india, forex or indices"
        )
    cache_key = f"{m.value}:{limit}"
    hit = _screener_cache.get(cache_key)
    cached = bool(hit and time.time() - hit[0] < _SCREENER_TTL_S)
    rows = await _screen_market(m, limit)
    return {"market": m.value, "count": len(rows), "cached": cached, "rows": rows}


@app.post("/api/screener/nl")
async def screener_nl(
    body: NlScreenRequest,
    request: Request = None,
) -> dict[str, Any]:
    """Natural-language screen: the query is translated into mechanical
    filters, then applied by the deterministic screener over real rows."""
    check_rate(request)
    spec = parse_screen_query(body.query, body.market or "crypto")
    try:
        m = Market(spec["market"])
    except ValueError:
        raise HTTPException(status_code=400, detail="could not determine market")
    rows = await _screen_market(m, 60)

    out: list[dict[str, Any]] = []
    for r in rows:
        chg = r.get("change_pct")
        if spec["min_change_pct"] is not None and (
            chg is None or chg < spec["min_change_pct"]
        ):
            continue
        if spec["max_change_pct"] is not None and (
            chg is None or chg > spec["max_change_pct"]
        ):
            continue
        last = r.get("last") or 0.0
        if spec["min_price"] is not None and last < spec["min_price"]:
            continue
        if spec["max_price"] is not None and last > spec["max_price"]:
            continue
        if spec["min_volume"] is not None and (r.get("volume") or 0) < spec["min_volume"]:
            continue
        span = (r.get("high") or 0.0) - (r.get("low") or 0.0)
        pos = ((last - (r.get("low") or 0.0)) / span) if span > 0 else 0.5
        if spec["range_pos_min"] is not None and pos < spec["range_pos_min"]:
            continue
        if spec["range_pos_max"] is not None and pos > spec["range_pos_max"]:
            continue
        out.append(r)

    key = spec["sort"]
    desc = spec["desc"]

    def sort_key(r: dict[str, Any]) -> float:
        v = r.get(key)
        if v is None:
            return float("-inf") if desc else float("inf")
        return v

    out.sort(key=sort_key, reverse=desc)
    out = out[: min(spec["limit"], body.limit)]
    return {
        "query": body.query,
        "market": m.value,
        "spec": spec,
        "count": len(out),
        "rows": out,
    }


# ------------------------------------------------- autonomous intelligence
@app.post("/api/intel/analyze")
async def intel_analyze(
    body: IntelAnalyzeRequest,
    request: Request,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    try:
        Market(body.market)
    except ValueError:
        raise HTTPException(
            status_code=400, detail="market must be crypto, india, forex or indices"
        )
    try:
        out = await analyze_intel(
            md_service, backtester, body.market, body.symbol, body.timeframe, body.goal
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"analysis failed: {exc}")

    run_id = str(uuid.uuid4())
    record = {
        "id": run_id,
        "user_id": user.id,
        "market": body.market,
        "symbol": body.symbol,
        "timeframe": body.timeframe,
        "goal": body.goal,
        "decision": out["decision"],
        "regime": out["regime"],
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    _intel_history.append(record)
    if len(_intel_history) > 100:
        del _intel_history[:50]

    mon = out["decision"].get("monitor")
    if mon:
        _intel_watch[run_id] = {
            **mon,
            "run_id": run_id,
            "user_id": user.id,
            "entry_zone": out["decision"].get("entry_zone"),
        }
        if len(_intel_watch) > 20:
            oldest = sorted(
                _intel_watch.items(), key=lambda kv: kv[1].get("created_at", 0)
            )[: len(_intel_watch) - 20]
            for k, _v in oldest:
                _intel_watch.pop(k, None)

    if db.configured:
        try:
            await db.insert(
                "intel_runs",
                {
                    "id": run_id,
                    "user_id": user.id,
                    "market": body.market,
                    "symbol": body.symbol,
                    "timeframe": body.timeframe,
                    "goal": body.goal,
                    "regime": out["regime"],
                    "decision": out["decision"],
                },
            )
        except Exception:
            pass
    return {"id": run_id, **out}


@app.get("/api/intel/history")
async def intel_history(
    limit: int = Query(default=20, ge=1, le=100),
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    if db.configured:
        try:
            rows = await db.select(
                "intel_runs",
                {"user_id": f"eq.{user.id}"},
                order="created_at.desc",
                limit=limit,
            )
        except Exception:
            rows = []
    if not rows:
        rows = [r for r in reversed(_intel_history) if r.get("user_id") == user.id][:limit]
    return {"count": len(rows), "runs": rows}


@app.get("/api/intel/accuracy")
async def intel_accuracy(
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    outcomes: list[dict[str, Any]] = list(_intel_outcomes)
    if db.configured:
        try:
            db_rows = await db.select(
                "intel_outcomes", {"user_id": f"eq.{user.id}"}, limit=200
            )
            if db_rows:
                outcomes = db_rows
        except Exception:
            pass
    stats = accuracy_stats(outcomes)
    return {**stats, "recent": outcomes[-10:]}


@app.get("/api/intel/guard")
async def intel_guard_status(
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    lim = intel_guard.limits
    return {
        "real_execution_enabled": REAL_EXECUTION_ENABLED,
        "kill_switch": intel_guard.kill_switch,
        "limits": {
            "max_order_notional": lim.max_order_notional,
            "max_open_positions": lim.max_open_positions,
            "max_daily_loss_pct": lim.max_daily_loss_pct,
        },
        "audit_tail": list(intel_guard.audit_log)[-20:],
    }


@app.post("/api/intel/execute")
async def intel_execute(
    body: IntelExecuteRequest,
    request: Request,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    try:
        Market(body.market)
    except ValueError:
        raise HTTPException(
            status_code=400, detail="market must be crypto, india, forex or indices"
        )
    acct, positions, _orders, _keys = await _load_paper_state(user.id)
    price = body.price
    if price is None:
        try:
            q = await md_service.quote(Market(body.market), body.symbol)
            price = getattr(q, "last", None)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"quote unavailable: {exc}")
    if not price or price <= 0:
        raise HTTPException(status_code=400, detail="price required")

    starting = float(acct.get("starting_balance") or acct.get("balance") or 1.0)
    day_pnl_pct = (float(acct["balance"]) - starting) / max(starting, 1.0) * 100
    order_meta = {
        "market": body.market,
        "symbol": body.symbol,
        "side": body.side,
        "quantity": body.quantity,
        "notional": round(float(body.quantity) * float(price), 4),
        "paper": True,
    }
    allowed, reason = intel_guard.check(
        order_meta, open_positions=len(positions), day_pnl_pct=day_pnl_pct
    )
    audit = intel_guard.record(order_meta, allowed, reason)
    if db.configured:
        try:
            await db.insert(
                "execution_audit",
                {
                    "id": str(uuid.uuid4()),
                    "user_id": user.id,
                    "allowed": allowed,
                    "reason": reason,
                    "order": order_meta,
                },
            )
        except Exception:
            pass
    if not allowed:
        raise HTTPException(status_code=403, detail=f"execution blocked: {reason}")
    paper_body = PaperOrderRequest(
        market=body.market,
        symbol=body.symbol,
        side=body.side,
        quantity=body.quantity,
        order_type=body.order_type,
        price=body.price,
        stop_loss=body.stop_loss,
        take_profit=body.take_profit,
    )
    result = await paper_order(paper_body, user=user, request=request)
    return {"guard": audit, **result}


# ------------------------------------------------------------ MT5 integration
# SIGNAL-ONLY: no order_send / position modification / trade closing exists
# anywhere in this integration. The user executes every trade manually in
# their own MT5 terminal and confirms it back to QUONTRA.


def _mt5_bridge_error(exc: Exception) -> HTTPException:
    if isinstance(exc, ValueError):
        return HTTPException(status_code=400, detail=str(exc))
    return HTTPException(status_code=502, detail=f"MT5 bridge error: {exc}")


async def _mt5_event(user_id: str, signal: dict[str, Any], event: str) -> None:
    if not db.configured:
        return
    try:
        await db.insert(
            "mt5_signal_events",
            {
                "id": str(uuid.uuid4()),
                "user_id": user_id,
                "signal_id": signal["id"],
                "event": event,
                "payload": {
                    "status": signal.get("status"),
                    "manual_entry_price": signal.get("manual_entry_price"),
                    "result_pnl_pct": signal.get("result_pnl_pct"),
                },
            },
        )
    except Exception:
        pass


@app.get("/api/mt5/status")
async def mt5_status(
    request: Request = None,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    _check_mt5_bridge(request)
    return await mt5_bridge.status()


@app.get("/api/mt5/instruments")
async def mt5_instruments(
    request: Request = None,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    _check_mt5_bridge(request)
    if not mt5_bridge.available:
        raise HTTPException(status_code=503, detail="MT5 bridge unavailable on this host")
    try:
        rows = await mt5_bridge.instruments()
    except Exception as exc:
        raise _mt5_bridge_error(exc)
    return {"count": len(rows), "instruments": rows}


@app.get("/api/mt5/quote")
async def mt5_quote(
    symbol: str = Query(min_length=1),
    request: Request = None,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    _check_mt5_bridge(request)
    try:
        return await mt5_bridge.quote(symbol)
    except Exception as exc:
        raise _mt5_bridge_error(exc)


@app.get("/api/mt5/spec")
async def mt5_spec(
    symbol: str = Query(min_length=1),
    request: Request = None,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    _check_mt5_bridge(request)
    try:
        return await mt5_bridge.spec(symbol)
    except Exception as exc:
        raise _mt5_bridge_error(exc)


@app.get("/api/mt5/candles")
async def mt5_candles(
    symbol: str = Query(min_length=1),
    timeframe: str = Query(default="1h"),
    limit: int = Query(default=200, ge=10, le=2000),
    request: Request = None,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    _check_mt5_bridge(request)
    try:
        data = await mt5_bridge.candles(symbol, timeframe, limit)
    except Exception as exc:
        raise _mt5_bridge_error(exc)
    return {
        "symbol": data["symbol"],
        "timeframe": data["timeframe"],
        "count": len(data["candles"]),
        "duplicates": data["duplicates"],
        "missing": data["missing"],
        "fresh": data["fresh"],
        "last_age_s": data["last_age_s"],
        "candles": [c.to_dict() for c in data["candles"]],
    }


@app.post("/api/mt5/analyze")
async def mt5_analyze(
    body: Mt5AnalyzeRequest,
    request: Request,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    check_rate(request)
    _check_mt5_bridge(request)
    if not mt5_bridge.available:
        raise HTTPException(status_code=503, detail="MT5 bridge unavailable on this host")
    tfs = [body.timeframe]
    for tf in ("4h", "1D"):
        if tf != body.timeframe:
            tfs.append(tf)
    candles_by_tf: dict[str, Any] = {}
    quality: dict[str, Any] = {}
    for tf in tfs:
        try:
            data = await mt5_bridge.candles(body.symbol, tf, 200)
        except Exception as exc:
            if tf == body.timeframe:
                raise _mt5_bridge_error(exc)
            continue  # higher timeframe is supporting evidence only
        candles_by_tf[tf] = data["candles"]
        quality[tf] = {
            k: data[k] for k in ("duplicates", "missing", "fresh", "last_age_s")
        }
    if not quality.get(body.timeframe, {}).get("fresh", False):
        raise HTTPException(
            status_code=409,
            detail="broker feed is stale for this timeframe - refresh the terminal and retry",
        )

    signal = await build_mt5_signal(
        body.symbol, body.timeframe, candles_by_tf, backtester, body.strategy
    )
    signal["data_quality"] = quality
    record, duplicate = mt5_signals.add(user.id, signal)
    if db.configured and not duplicate:
        try:
            await db.insert(
                "mt5_signals",
                {
                    "id": record["id"],
                    "user_id": user.id,
                    "instrument": record["instrument"],
                    "direction": record["direction"],
                    "timeframe": record["timeframe"],
                    "strategy": record["strategy"],
                    "confidence": record["confidence"],
                    "status": record["status"],
                    "payload": record,
                    "expires_at": datetime.fromtimestamp(
                        record["expires_at"], tz=timezone.utc
                    ).isoformat(),
                },
            )
        except Exception:
            pass
    return {"duplicate": duplicate, **record}


@app.get("/api/mt5/signals")
async def mt5_signals_list(
    status: str | None = Query(default=None),
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    rows = mt5_signals.list_for(user.id, status)
    return {"count": len(rows), "signals": rows}


@app.post("/api/mt5/signals/{signal_id}/execute")
async def mt5_mark_executed(
    signal_id: str,
    body: Mt5ExecuteConfirmRequest,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """User confirms they manually executed the setup in their terminal."""
    s = mt5_signals.update(
        user.id,
        signal_id,
        {
            "status": "executed",
            "executed_at": int(time.time()),
            "manual_entry_price": body.entry_price,
            "note": body.note,
        },
    )
    if s is None:
        raise HTTPException(status_code=404, detail="signal not found")
    await _mt5_event(user.id, s, "executed")
    return s


@app.post("/api/mt5/signals/{signal_id}/cancel")
async def mt5_cancel(
    signal_id: str,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    s = mt5_signals.update(
        user.id, signal_id, {"status": "cancelled", "cancelled_at": int(time.time())}
    )
    if s is None:
        raise HTTPException(status_code=404, detail="signal not found")
    await _mt5_event(user.id, s, "cancelled")
    return s


@app.post("/api/mt5/signals/{signal_id}/result")
async def mt5_record_result(
    signal_id: str,
    body: Mt5ResultRequest,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Record the user's actual entry/exit after manual trading."""
    s = mt5_signals.get(user.id, signal_id)
    if s is None:
        raise HTTPException(status_code=404, detail="signal not found")
    sign = 1 if s["direction"] == "BUY" else -1
    pnl_pct = round((body.exit_price - body.entry_price) / body.entry_price * 100 * sign, 4)
    trade = {
        "id": str(uuid.uuid4()),
        "signal_id": signal_id,
        "user_id": user.id,
        "symbol": s["instrument"],
        "direction": s["direction"],
        "entry": body.entry_price,
        "exit": body.exit_price,
        "pnl_pct": pnl_pct,
        "exit_reason": body.exit_reason,
        "closed_at": int(time.time()),
    }
    _mt5_trades.append(trade)
    mt5_signals.update(
        user.id,
        signal_id,
        {
            "status": "closed",
            "result_pnl_pct": pnl_pct,
            "closed_at": trade["closed_at"],
        },
    )
    if db.configured:
        try:
            await db.insert(
                "mt5_trades",
                {
                    "id": trade["id"],
                    "user_id": user.id,
                    "signal_id": signal_id,
                    "symbol": trade["symbol"],
                    "direction": trade["direction"],
                    "entry_price": trade["entry"],
                    "exit_price": trade["exit"],
                    "pnl_pct": trade["pnl_pct"],
                    "exit_reason": trade["exit_reason"],
                },
            )
        except Exception:
            pass
    await _mt5_event(user.id, {**s, "result_pnl_pct": pnl_pct}, "closed")
    return trade


@app.get("/api/mt5/performance")
async def mt5_performance(
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    trades = [t for t in _mt5_trades if t.get("user_id") == user.id]
    return {**performance_stats(trades), "recent": trades[-10:]}


# ------------------------------------------------------------------- admin
def _admin_allowlist() -> set[str]:
    return {e.strip().lower() for e in settings.admin_emails.split(",") if e.strip()}


async def require_admin(user: AuthUser = Depends(get_current_user)) -> AuthUser:
    # Login temporarily removed — admin is open. Restore the allowlist check
    # when auth comes back:
    # allowed = _admin_allowlist()
    # if allowed and (not user.email or user.email.lower() not in allowed):
    #     raise HTTPException(status_code=403, detail="Admin access not granted")
    return user


@app.get("/api/admin/overview")
async def admin_overview(
    request: Request = None, user: AuthUser = Depends(require_admin)
) -> dict[str, Any]:
    check_rate(request)
    counts: dict[str, Any] = {}
    for table in (
        "profiles",
        "signals",
        "monitor_targets",
        "price_alerts",
        "notification_events",
        "backtest_runs",
        "activity_feed",
        "paper_accounts",
        "watchlist_items",
    ):
        try:
            counts[table] = await db.count(table)
        except Exception:
            counts[table] = None
    try:
        triggered = await db.count("price_alerts", {"status": "eq.triggered"})
    except Exception:
        triggered = 0
    since = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    for key, table, filt in (
        ("signals_24h", "signals", {"created_at": f"gt.{since}"}),
        ("notifications_24h", "notification_events", {"created_at": f"gt.{since}"}),
        ("activity_24h", "activity_feed", {"created_at": f"gt.{since}"}),
    ):
        try:
            counts[key] = await db.count(table, filt)
        except Exception:
            counts[key] = None
    health_payload = await health()
    return {
        "counts": counts,
        "alerts": {
            "active": max((counts.get("price_alerts") or 0) - triggered, 0),
            "triggered": triggered,
        },
        "monitors_active": len(monitor.targets),
        "services": health_payload.get("services", {}),
        "access": {
            "open": not _admin_allowlist(),
            "allowlist": sorted(_admin_allowlist()),
        },
        "user": {"id": user.id, "email": user.email},
    }


@app.get("/api/admin/users")
async def admin_users(
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=25, ge=1, le=100),
    request: Request = None,
    user: AuthUser = Depends(require_admin),
) -> dict[str, Any]:
    check_rate(request)
    key = settings.supabase_service_role_key
    if not settings.supabase_url or not key:
        raise HTTPException(
            status_code=503, detail="Supabase admin API not configured"
        )
    url = f"{settings.supabase_url.rstrip('/')}/auth/v1/admin/users"
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(
            url,
            params={"page": page, "per_page": per_page},
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
        )
    if resp.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"Supabase admin API error: {resp.text[:200]}",
        )
    data = resp.json()
    rows = data.get("users") or []
    users = [
        {
            "id": u.get("id"),
            "email": u.get("email"),
            "created_at": u.get("created_at"),
            "last_sign_in_at": u.get("last_sign_in_at"),
            "confirmed": bool(u.get("email_confirmed_at")),
            "provider": (u.get("app_metadata") or {}).get("provider"),
        }
        for u in rows
    ]
    return {"count": len(users), "page": page, "users": users}


@app.get("/api/admin/notifications")
async def admin_notifications(
    limit: int = Query(default=50, ge=1, le=200),
    request: Request = None,
    user: AuthUser = Depends(require_admin),
) -> dict[str, Any]:
    check_rate(request)
    rows = await db.select(
        "notification_events", {}, order="created_at.desc", limit=limit
    )
    return {"count": len(rows), "notifications": rows}


@app.get("/api/admin/alerts")
async def admin_alerts(
    limit: int = Query(default=50, ge=1, le=200),
    request: Request = None,
    user: AuthUser = Depends(require_admin),
) -> dict[str, Any]:
    check_rate(request)
    rows = await db.select("price_alerts", {}, order="created_at.desc", limit=limit)
    return {"count": len(rows), "alerts": rows}


@app.get("/api/admin/activity")
async def admin_activity(
    limit: int = Query(default=50, ge=1, le=200),
    request: Request = None,
    user: AuthUser = Depends(require_admin),
) -> dict[str, Any]:
    check_rate(request)
    rows = await db.select("activity_feed", {}, order="created_at.desc", limit=limit)
    return {"count": len(rows), "activity": rows}


class BroadcastIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=1000)
    kind: str = Field(default="broadcast", max_length=40)


@app.post("/api/admin/broadcast")
async def admin_broadcast(
    payload: BroadcastIn,
    request: Request = None,
    user: AuthUser = Depends(require_admin),
) -> dict[str, Any]:
    """Fan a notification out to every registered user (browser toast + feed)."""
    check_rate(request)
    if not db.configured:
        raise HTTPException(status_code=503, detail="Database not configured")
    profiles = await db.select("profiles", {}, limit=1000)
    created = 0
    for p in profiles:
        try:
            await db.insert(
                "notification_events",
                {
                    "id": str(uuid.uuid4()),
                    "user_id": p["id"],
                    "kind": payload.kind,
                    "title": payload.title,
                    "body": payload.body,
                },
            )
            created += 1
        except Exception:
            continue
    return {"delivered": created, "requested": len(profiles)}


# ---------------------------------------------------------------- websocket
@app.websocket("/ws/market")
async def market_ws(ws: WebSocket) -> None:
    await ws.accept()
    try:
        await ws_manager.client_loop(ws)
    except Exception:
        try:
            await ws.close()
        except Exception:
            pass

