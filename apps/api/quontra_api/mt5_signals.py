"""MT5 signal generation and management - SIGNAL-ONLY.

Builds complete, manual-execution trade setups from the broker's own candle
feed by reusing QUONTRA's deterministic machinery (strategy backtests, risk
math, structure/liquidity analysis). Nothing here places, modifies or closes
orders: the user copies the setup into their terminal and confirms the
execution themselves.

Confidence is a documented heuristic agreement score - never presented as a
probability of winning.
"""

from __future__ import annotations

import time
import uuid
from typing import Any

from .backtest import BacktestConfig, BacktestEngine
from .intel.tools import ToolBox
from .marketdata import TIMEFRAME_SECONDS, Candle

EXPIRY_BARS: dict[str, int] = {
    "1m": 60,
    "5m": 30,
    "15m": 16,
    "30m": 12,
    "1h": 8,
    "4h": 6,
    "1D": 3,
    "1W": 2,
}

CONFIDENCE_METHOD = (
    "heuristic agreement score: base 50 + 6×(timeframe agreement) + backtest-sharpe term "
    "(-15..+20) + 5 if R:R≥2 − 8×(risk/liquidity/backtest conflicts); clamped 5-95. "
    "NOT a probability of winning."
)

FINAL_STATUSES = ("expired", "invalidated", "cancelled", "closed")


def _hold(
    symbol: str, timeframe: str, why: str, regime: str = "unknown"
) -> dict[str, Any]:
    now = int(time.time())
    return {
        "id": str(uuid.uuid4()),
        "instrument": symbol,
        "market": "mt5",
        "timeframe": timeframe,
        "direction": "HOLD",
        "strategy": "-",
        "entry_zone": None,
        "stop_loss": None,
        "take_profit": [],
        "risk_reward": None,
        "reasoning": f"HOLD: {why}",
        "confidence": 5,
        "confidence_method": "insufficient evidence - HOLD floor. " + CONFIDENCE_METHOD,
        "regime": regime,
        "evidence": [],
        "invalidation": ["re-run when fresh broker data is available"],
        "created_at": now,
        "expires_at": now
        + EXPIRY_BARS.get(timeframe, 8) * TIMEFRAME_SECONDS.get(timeframe, 3600),
        "status": "active",
    }


async def build_mt5_signal(
    symbol: str,
    timeframe: str,
    candles_by_tf: dict[str, list[Candle]],
    backtester: BacktestEngine,
    strategy: str | None = None,
) -> dict[str, Any]:
    base = candles_by_tf.get(timeframe) or []
    if len(base) < 80:
        return _hold(
            symbol, timeframe, f"insufficient broker candles on {timeframe} ({len(base)})"
        )

    facts = {tf: ToolBox.snapshot_from_candles(cs) for tf, cs in candles_by_tf.items()}
    regime = ToolBox.classify_regime(facts, timeframe)

    candidates = [strategy] if strategy else ToolBox.candidate_strategies(regime, limit=2)
    backtests: list[dict[str, Any]] = []
    for key in candidates:
        try:
            res = await backtester.run_on_candles(
                base,
                key,
                timeframe,
                {},
                BacktestConfig(starting_equity=10_000, risk_per_trade_pct=1.0),
            )
            backtests.append(
                {
                    "strategy": key,
                    "trades": res.total_trades,
                    "win_rate": round(res.win_rate, 4),
                    "sharpe": round(res.sharpe, 4),
                    "net_pnl_pct": round(res.net_pnl_pct, 4),
                    "max_drawdown_pct": round(res.max_drawdown_pct, 4),
                }
            )
        except Exception as exc:
            backtests.append({"strategy": key, "error": str(exc)[:160]})
    ok = [b for b in backtests if "error" not in b]
    best = max(ok, key=lambda b: (b["sharpe"], b["win_rate"]), default=None)

    levels = ToolBox.levels(base)
    liq = ToolBox.liquidity(base)
    price = base[-1].close
    atr_v = facts.get(timeframe, {}).get("atr14") or price * 0.005

    sup = levels["support"][0]["price"] if levels["support"] else None
    res_lvl = levels["resistance"][0]["price"] if levels["resistance"] else None
    dist_sup = (price - sup) / price * 100 if sup else None
    dist_res = (res_lvl - price) / price * 100 if res_lvl else None

    base_regime = regime.split(":")[0]
    side = "flat"
    if base_regime == "trend_up":
        side = "long"
    elif base_regime == "trend_down":
        side = "short"
    elif sup is not None and dist_sup is not None and dist_sup <= atr_v / price * 100 * 0.6:
        side = "long"
    elif res_lvl is not None and dist_res is not None and dist_res <= atr_v / price * 100 * 0.6:
        side = "short"

    evidence: list[dict[str, Any]] = [
        {
            "claim": f"Regime {regime} on {timeframe} (EMA20/50 + ATR% breadth)",
            "source": f"candles.{timeframe}",
        },
        {
            "claim": (
                f"{len(levels['support'])} support / {len(levels['resistance'])} resistance "
                f"clusters; equal highs {liq['equal_highs'][-1:] or 'none'}; "
                f"equal lows {liq['equal_lows'][-1:] or 'none'}"
            ),
            "source": "structure",
        },
    ]

    entry = stop = None
    targets: list[float] = []
    if side == "long":
        entry = price
        stop_ref = (sup - atr_v * 0.25) if sup is not None else price - atr_v * 1.5
        stop = min(stop_ref, entry - atr_v * 0.6)
        targets = [r["price"] for r in levels["resistance"]][:2] or [
            entry + (entry - stop) * 2,
            entry + (entry - stop) * 3,
        ]
    elif side == "short":
        entry = price
        stop_ref = (res_lvl + atr_v * 0.25) if res_lvl is not None else price + atr_v * 1.5
        stop = max(stop_ref, entry + atr_v * 0.6)
        targets = [s["price"] for s in levels["support"]][:2] or [
            entry - (stop - entry) * 2,
            entry - (stop - entry) * 3,
        ]

    risk = ToolBox.risk(entry, stop, targets) if side != "flat" else None

    agreement = 0
    side_dir = 1 if side == "long" else (-1 if side == "short" else 0)
    for tf, s in facts.items():
        if not s.get("available") or side_dir == 0:
            continue
        p, e20, e50 = s.get("last"), s.get("ema20"), s.get("ema50")
        if not (p and e20 and e50):
            continue
        tf_dir = 1 if p > e50 else -1
        if tf_dir == side_dir:
            agreement += 1
            evidence.append({"claim": f"{tf} trend agrees with {side}", "source": f"candles.{tf}"})
        else:
            agreement -= 1
            evidence.append({"claim": f"{tf} trend opposes {side}", "source": f"candles.{tf}"})

    conflicts = 0
    if best:
        evidence.append(
            {
                "claim": (
                    f"Backtest {best['strategy']}: {best['trades']} trades · "
                    f"win {best['win_rate'] * 100:.0f}% · sharpe {best['sharpe']} · "
                    f"net {best['net_pnl_pct']}% · maxDD {best['max_drawdown_pct']}%"
                ),
                "source": f"backtest.{best['strategy']}",
            }
        )
        if best["sharpe"] < 0.5 or best["win_rate"] < 0.45:
            conflicts += 1
            evidence.append(
                {"claim": "Weak historical edge for this regime", "source": "backtest"}
            )
    else:
        conflicts += 1
        evidence.append({"claim": "No usable backtest evidence", "source": "backtest"})

    if risk and risk.get("valid"):
        evidence.append(
            {
                "claim": f"R:R {risk['best_rr']} · size {risk['position_size']} units · risk ₹{risk['risk_amount']} of ₹10,000",
                "source": "risk",
            }
        )
        if risk["best_rr"] < 1.5:
            conflicts += 1
            evidence.append({"claim": f"Thin R:R {risk['best_rr']} < 1.5", "source": "risk"})
    elif side != "flat":
        conflicts += 1
        evidence.append({"claim": "Risk sizing rejected the setup", "source": "risk"})

    if side == "long" and liq.get("swept_highs"):
        conflicts += 1
        evidence.append({"claim": "Recent sweep above highs (bull trap risk)", "source": "liquidity"})
    if side == "short" and liq.get("swept_lows"):
        conflicts += 1
        evidence.append({"claim": "Recent sweep below lows (bear trap risk)", "source": "liquidity"})

    confidence = 50 + agreement * 6
    if best:
        confidence += max(-15, min(20, int(best["sharpe"] * 10)))
    if risk and risk.get("valid") and risk["best_rr"] >= 2:
        confidence += 5
    confidence -= 8 * conflicts
    confidence = max(5, min(95, confidence))

    blocked = (
        side == "flat"
        or conflicts >= 3
        or best is None
        or (risk is not None and not risk.get("valid", False))
    )
    direction = "HOLD" if blocked else ("BUY" if side == "long" else "SELL")

    now = int(time.time())
    expires = now + EXPIRY_BARS.get(timeframe, 8) * TIMEFRAME_SECONDS.get(timeframe, 3600)
    pad = abs(entry - stop) * 0.1 if (entry and stop) else 0.0
    entry_zone = [round(entry - pad, 6), round(entry + pad, 6)] if entry and not blocked else None

    if blocked:
        why = []
        if side == "flat":
            why.append("no directional structure edge")
        if conflicts >= 3:
            why.append(f"{conflicts} conflicts")
        if best is None:
            why.append("no usable backtest")
        if risk is not None and not risk.get("valid", False):
            why.append("risk rejected")
        reasoning = "HOLD: " + "; ".join(why)
    else:
        reasoning = (
            f"{direction} {symbol} on {timeframe}: regime {regime}, "
            f"{'%.4f' % entry} entry with stop {'%.4f' % stop} and targets "
            f"{', '.join('%.4f' % t for t in targets)} "
            f"({len([e for e in evidence if 'agrees' in e['claim']])} agreeing timeframes, "
            f"{conflicts} conflicts)."
        )

    invalidation = [
        f"price closes beyond stop {('%.4f' % stop) if stop else '-'} on {timeframe}",
        "regime flips against the setup on the higher timeframe",
        "broker data becomes stale or disconnected",
    ]

    return {
        "id": str(uuid.uuid4()),
        "instrument": symbol,
        "market": "mt5",
        "timeframe": timeframe,
        "direction": direction,
        "strategy": best["strategy"] if best else "-",
        "entry_zone": entry_zone,
        "stop_loss": None if blocked else round(stop, 6),
        "take_profit": [] if blocked else [round(t, 6) for t in targets],
        "risk_reward": (risk.get("best_rr") if not blocked and risk else None),
        "reasoning": reasoning,
        "confidence": confidence,
        "confidence_method": CONFIDENCE_METHOD,
        "regime": regime,
        "evidence": evidence,
        "backtests": backtests,
        "invalidation": invalidation,
        "created_at": now,
        "expires_at": expires,
        "status": "active",
    }


class SignalStore:
    """In-memory signal book with per-user isolation and duplicate guards.

    Mirrors to Supabase best-effort in main.py; this class stays pure so
    isolation/expiry/dedupe rules are testable without a database.
    """

    def __init__(self) -> None:
        self._items: dict[str, dict[str, Any]] = {}

    def add(self, user_id: str, signal: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        """Returns (signal, is_duplicate). A duplicate is an active same-side
        signal for the same instrument/timeframe within the last hour."""
        if signal["direction"] != "HOLD":
            for s in self._items.values():
                if (
                    s.get("user_id") == user_id
                    and s["instrument"] == signal["instrument"]
                    and s["timeframe"] == signal["timeframe"]
                    and s["direction"] == signal["direction"]
                    and s["status"] == "active"
                    and abs(int(signal["created_at"]) - int(s["created_at"])) < 3600
                ):
                    return s, True
        record = {**signal, "user_id": user_id}
        self._items[record["id"]] = record
        return record, False

    def list_for(self, user_id: str, status: str | None = None) -> list[dict[str, Any]]:
        rows = [
            s
            for s in self._items.values()
            if s.get("user_id") == user_id and (status is None or s["status"] == status)
        ]
        return sorted(rows, key=lambda s: s["created_at"], reverse=True)

    def active_all(self) -> list[dict[str, Any]]:
        return [s for s in self._items.values() if s["status"] == "active"]

    def get(self, user_id: str, signal_id: str) -> dict[str, Any] | None:
        s = self._items.get(signal_id)
        if s is None or s.get("user_id") != user_id:
            return None
        return s

    def update(
        self, user_id: str, signal_id: str, patch: dict[str, Any]
    ) -> dict[str, Any] | None:
        s = self.get(user_id, signal_id)
        if s is None:
            return None
        s.update(patch)
        return s

    def sweep(
        self, now: int, prices: dict[str, float]
    ) -> list[dict[str, Any]]:
        """Expire stale signals and invalidate those whose stop was crossed."""
        changed: list[dict[str, Any]] = []
        for s in self._items.values():
            if s["status"] != "active":
                continue
            if now > int(s.get("expires_at") or 0):
                s["status"] = "expired"
                changed.append(s)
                continue
            price = prices.get(s["instrument"])
            if not price or s["direction"] == "HOLD":
                continue
            stop = s.get("stop_loss")
            if stop is None:
                continue
            if (s["direction"] == "BUY" and price <= stop) or (
                s["direction"] == "SELL" and price >= stop
            ):
                s["status"] = "invalidated"
                s["invalidated_price"] = price
                changed.append(s)
        return changed


def performance_stats(trades: list[dict[str, Any]]) -> dict[str, Any]:
    pnls = [float(t.get("pnl_pct") or 0.0) for t in trades]
    wins = [p for p in pnls if p > 0]
    return {
        "trades": len(pnls),
        "wins": len(wins),
        "losses": len(pnls) - len(wins),
        "win_rate": round(len(wins) / len(pnls), 4) if pnls else 0.0,
        "avg_pnl_pct": round(sum(pnls) / len(pnls), 4) if pnls else 0.0,
        "total_pnl_pct": round(sum(pnls), 4),
    }
