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
import time
import uuid
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Query, Request, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from quontra_api.auth import AuthUser, get_current_user
from quontra_api.backtest import BacktestConfig, BacktestEngine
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
from quontra_api.notifications import NotificationService, NotificationSettings
from quontra_api.paper import PaperTradingEngine
from quontra_api.strategies import CATEGORIES, list_strategies
from quontra_api.supabase_client import SupabaseClient
from quontra_api.ws import ConnectionManager

# ----------------------------------------------------------------- services
settings = get_settings()
md_service = MarketDataService()
db = SupabaseClient()
engine = AnalysisEngine(md_service)
backtester = BacktestEngine(md_service)
paper_engine = PaperTradingEngine(md_service, settings.paper_starting_balance)
notifications = NotificationService()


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


# PostgREST rejects unknown columns — only send real table columns.
_ORDER_COLS = (
    "id", "user_id", "idempotency_key", "market", "symbol", "side", "type",
    "quantity", "price", "status", "reason", "created_at",
)
_POSITION_COLS = (
    "id", "user_id", "market", "symbol", "side", "quantity", "entry_price",
    "stop_loss", "take_profit", "opened_at", "closed_at", "exit_price",
    "realized_pnl",
)


def _pick(row: dict[str, Any], cols: tuple[str, ...]) -> dict[str, Any]:
    return {k: row[k] for k in cols if k in row}


monitor = SignalMonitor(engine, persist=persist_signal, notify=notify)
ws_manager = ConnectionManager(md_service)


@asynccontextmanager
async def lifespan(_: FastAPI):
    monitor.start()
    heartbeat = asyncio.create_task(_heartbeat_loop())
    yield
    await monitor.stop()
    heartbeat.cancel()
    await md_service.close()
    await db.close()


async def _heartbeat_loop() -> None:
    while True:
        await asyncio.sleep(15)
        try:
            await ws_manager.push_heartbeat()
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
    ip = request.client.host if request.client else "unknown"
    now = time.time()
    hits = [t for t in _rate.get(ip, []) if now - t < RATE_WINDOW]
    if len(hits) >= RATE_LIMIT:
        raise HTTPException(status_code=429, detail="Rate limit exceeded")
    hits.append(now)
    _rate[ip] = hits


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
            "india_provider": settings.india_provider or "not configured",
            "forex_provider": settings.forex_provider or "not configured",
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
    limit: int = Query(default=300, ge=10, le=1500),
    request: Request = None,
) -> dict[str, Any]:
    check_rate(request)
    if tf not in TIMEFRAME_SECONDS:
        raise HTTPException(status_code=400, detail=f"Unsupported timeframe: {tf}")
    try:
        candles = await md_service.candles(market, symbol, tf, limit=limit)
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
async def strategies(request: Request) -> dict[str, Any]:
    check_rate(request)
    return {"count": len(list_strategies()), "categories": CATEGORIES, "strategies": list_strategies()}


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
    )
    try:
        result = await backtester.run(
            body.market,
            body.symbol,
            body.strategy,
            body.timeframe,
            params=body.params,
            config=cfg,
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
    return {
        "balance": acct["balance"],
        "starting_balance": acct.get("starting_balance", settings.paper_starting_balance),
        "realized_pnl": acct.get("realized_pnl", 0),
        "equity": round(equity, 6),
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
    )
    if not result.ok:
        raise HTTPException(status_code=400, detail=result.error)

    order = {**result.order, "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    try:
        new_acct, new_positions = paper_engine.apply_fill(
            account=acct, order=order, positions=positions
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    try:
        await db.insert("paper_orders", _pick(order, _ORDER_COLS))
        await db.update(
            "paper_accounts",
            {"user_id": f"eq.{user.id}"},
            {"balance": new_acct["balance"], "realized_pnl": new_acct["realized_pnl"]},
        )
        # replace open positions for this user
        for p in new_positions:
            if p.get("id"):
                try:
                    await db.upsert(
                        "paper_positions", _pick(p, _POSITION_COLS), on_conflict="id"
                    )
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
    await db.insert("paper_orders", _pick(order, _ORDER_COLS))
    await db.update(
        "paper_accounts",
        {"user_id": f"eq.{user.id}"},
        {"balance": new_acct["balance"], "realized_pnl": new_acct["realized_pnl"]},
    )
    # mark position closed if present in remaining list
    await db.update(
        "paper_positions",
        {"id": f"eq.{position_id}"},
        {
            "closed_at": order["created_at"],
            "exit_price": order["price"],
            "realized_pnl": new_acct["realized_pnl"],
        },
    )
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
    return paper_engine.performance(closed)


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
    return {"status": "monitoring", "key": t.key, "target": t.__dict__ | {"params": body.params}}


@app.delete("/api/signals/monitor")
async def stop_monitor(
    key: str = Query(), user: AuthUser = Depends(get_current_user)
) -> dict[str, Any]:
    t = monitor.targets.get(key)
    if t is None or t.user_id != user.id:
        raise HTTPException(status_code=404, detail="Monitor target not found")
    monitor.remove_target(key)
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
    user: AuthUser = Depends(get_current_user),
    request: Request = None,
) -> dict[str, Any]:
    check_rate(request)
    rows = await db.select(
        "notification_events",
        {"user_id": f"eq.{user.id}"},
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

