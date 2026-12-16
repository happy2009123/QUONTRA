"""Deterministic analysis tools shared by every intel agent.

These are the only source of numbers in the intelligence loop: candles from
the market-data service, indicators from the indicator library, historical
performance from the backtest engine, and risk math done here. Agents reason
over these facts; they never invent values.
"""

from __future__ import annotations

from typing import Any

from ..backtest import BacktestConfig, BacktestEngine
from ..indicators import atr, bollinger, ema, rsi
from ..marketdata import Candle, Market, MarketDataService
from ..strategies import list_strategies


def _last(series: list[float | None]) -> float | None:
    for v in reversed(series):
        if v is not None:
            return float(v)
    return None


def _pct(a: float, b: float) -> float:
    return (a - b) / b * 100.0 if b else 0.0


class ToolBox:
    def __init__(self, md: MarketDataService, backtester: BacktestEngine) -> None:
        self.md = md
        self.backtester = backtester

    # ---------------------------------------------------------- market data
    async def candles(self, market: str, symbol: str, timeframe: str, limit: int = 200) -> list[Candle]:
        return await self.md.candles(Market(market), symbol, timeframe, limit=limit)

    @staticmethod
    def snapshot_from_candles(cs: list[Candle]) -> dict[str, Any]:
        """Per-timeframe trend/volatility/momentum facts from candles.

        Shared by the intel orchestrator (market-data service) and the MT5
        broker integration (terminal feed) so both judge the same way.
        """
        if len(cs) < 60:
            return {"available": False, "error": f"only {len(cs)} candles"}
        close = cs[-1].close
        e20 = _last(ema(cs, 20))
        e50 = _last(ema(cs, 50))
        r = _last(rsi(cs, 14))
        a = _last(atr(cs, 14))
        upper, _mid, lower = bollinger(cs, 20, 2.0)
        upper, lower = upper[-1], lower[-1]
        width_pct = (upper - lower) / close * 100 if upper and lower and close else None
        vols = [c.volume for c in cs[-21:-1] if c.volume > 0]
        avg_vol = sum(vols) / len(vols) if vols else 0.0
        prev_e20 = None
        e20s = [v for v in ema(cs, 20) if v is not None]
        if len(e20s) > 10:
            prev_e20 = e20s[-11]
        slope_pct = _pct(e20, prev_e20) if (e20 and prev_e20) else None
        return {
            "available": True,
            "last": close,
            "candles": len(cs),
            "as_of": cs[-1].time,
            "ema20": e20,
            "ema50": e50,
            "ema20_slope_pct": slope_pct,
            "rsi14": r,
            "atr14": a,
            "atr_pct": (a / close * 100) if (a and close) else None,
            "bb_width_pct": width_pct,
            "volume_ratio": (cs[-1].volume / avg_vol) if avg_vol else None,
        }

    async def snapshot(self, market: str, symbol: str, timeframes: list[str]) -> dict[str, Any]:
        """Per-timeframe trend/volatility/momentum facts. Missing data is
        reported as unavailable, never filled in."""
        out: dict[str, Any] = {}
        for tf in timeframes:
            try:
                cs = await self.candles(market, symbol, tf, limit=200)
            except Exception as exc:
                out[tf] = {"available": False, "error": str(exc)}
                continue
            out[tf] = self.snapshot_from_candles(cs)
        return out

    # ------------------------------------------------------------- structure
    @staticmethod
    def swings(candles: list[Candle], window: int = 2, keep: int = 6) -> dict[str, list[float]]:
        highs: list[float] = []
        lows: list[float] = []
        for i in range(window, len(candles) - window):
            h = candles[i].high
            l = candles[i].low
            if all(h >= candles[j].high for j in range(i - window, i + window + 1) if j != i):
                highs.append(h)
            if all(l <= candles[j].low for j in range(i - window, i + window + 1) if j != i):
                lows.append(l)
        return {"highs": highs[-keep:], "lows": lows[-keep:]}

    @staticmethod
    def levels(candles: list[Candle], tolerance_pct: float = 0.25) -> dict[str, Any]:
        """Cluster swing highs/lows into support/resistance levels."""
        sw = ToolBox.swings(candles)
        raw = [("resistance", h) for h in sw["highs"]] + [("support", l) for l in sw["lows"]]
        clusters: list[dict[str, Any]] = []
        for kind, price in raw:
            for c in clusters:
                if abs(price - c["price"]) / c["price"] * 100 <= tolerance_pct:
                    c["touches"] += 1
                    c["price"] = (c["price"] * (c["touches"] - 1) + price) / c["touches"]
                    break
            else:
                clusters.append({"kind": kind, "price": price, "touches": 1})
        last = candles[-1].close
        sup = sorted(
            (c for c in clusters if c["price"] < last), key=lambda c: -c["price"]
        )[:3]
        res = sorted(
            (c for c in clusters if c["price"] > last), key=lambda c: c["price"]
        )[:3]
        return {
            "support": [{"price": round(c["price"], 6), "touches": c["touches"]} for c in sup],
            "resistance": [{"price": round(c["price"], 6), "touches": c["touches"]} for c in res],
            "as_of": candles[-1].time,
        }

    @staticmethod
    def liquidity(candles: list[Candle]) -> dict[str, Any]:
        """Equal highs/lows (resting liquidity) and recent sweeps."""
        sw = ToolBox.swings(candles, window=2, keep=10)
        atr_v = _last(atr(candles, 14)) or (candles[-1].close * 0.005)

        def equal(levels: list[float]) -> list[float]:
            out: list[float] = []
            for i, a in enumerate(levels):
                for b in levels[i + 1 :]:
                    if abs(a - b) <= atr_v * 0.25:
                        out.append(round((a + b) / 2, 6))
            return sorted(set(out))

        eq_highs = equal(sw["highs"])
        eq_lows = equal(sw["lows"])
        recent = candles[-5:]
        sweep_high = any(c.high > lvl and c.close < lvl for c in recent for lvl in eq_highs)
        sweep_low = any(c.low < lvl and c.close > lvl for c in recent for lvl in eq_lows)
        return {
            "equal_highs": eq_highs[-3:],
            "equal_lows": eq_lows[-3:],
            "swept_highs": sweep_high,
            "swept_lows": sweep_low,
            "as_of": candles[-1].time,
        }

    # ---------------------------------------------------------------- regime
    @staticmethod
    def classify_regime(snap: dict[str, Any], base_tf: str) -> str:
        s = snap.get(base_tf) or {}
        if not s.get("available"):
            for v in snap.values():
                if v.get("available"):
                    s = v
                    break
        if not s.get("available"):
            return "unknown"
        price = s["last"]
        e20, e50 = s.get("ema20"), s.get("ema50")
        slope = s.get("ema20_slope_pct") or 0.0
        atr_pct = s.get("atr_pct") or 0.0
        width = s.get("bb_width_pct") or 0.0
        vol_state = "normal"
        if atr_pct >= 2.5 or width >= 8:
            vol_state = "high_vol"
        elif atr_pct <= 0.5 and width <= 2:
            vol_state = "low_vol"
        if e20 and e50 and price > e20 > e50 and slope > 0:
            trend = "trend_up"
        elif e20 and e50 and price < e20 < e50 and slope < 0:
            trend = "trend_down"
        else:
            trend = "range"
        return trend if vol_state == "normal" else f"{trend}:{vol_state}"

    # ----------------------------------------------------------- strategies
    @staticmethod
    def candidate_strategies(regime: str, limit: int = 2) -> list[str]:
        prefs = {
            "trend_up": ["supertrend", "ema", "swing", "momentum", "macd", "trend"],
            "trend_down": ["supertrend", "ema", "swing", "momentum", "macd", "trend"],
            "range": ["rsi", "mean_reversion", "bollinger", "vwap", "sd", "sma"],
            "high_vol": ["sd", "swing", "breaker", "atr"],
            "low_vol": ["crt", "breakout", "sma"],
        }
        base = regime.split(":")[0]
        vol = regime.split(":")[1] if ":" in regime else ""
        wanted = list(prefs.get(base, []))
        if vol:
            wanted = list(prefs.get(vol, [])) + wanted
        available = [s["key"] for s in list_strategies()]
        picked = [k for k in dict.fromkeys(wanted) if k in available]
        return picked[:limit] or available[:limit]

    async def backtest(
        self, strategy: str, market: str, symbol: str, timeframe: str, bars: int = 800
    ) -> dict[str, Any]:
        try:
            res = await self.backtester.run(
                market,
                symbol,
                strategy,
                timeframe,
                params={},
                config=BacktestConfig(starting_equity=10_000, risk_per_trade_pct=1.0),
                bars=bars,
            )
        except Exception as exc:
            return {"strategy": strategy, "error": str(exc)}
        return {
            "strategy": strategy,
            "trades": res.total_trades,
            "win_rate": round(res.win_rate, 4),
            "net_pnl_pct": round(res.net_pnl_pct, 4),
            "sharpe": round(res.sharpe, 4),
            "max_drawdown_pct": round(res.max_drawdown_pct, 4),
            "profit_factor": round(res.profit_factor, 4),
        }

    # ------------------------------------------------------------------ risk
    @staticmethod
    def risk(
        entry: float,
        stop: float,
        targets: list[float],
        equity: float = 10_000.0,
        risk_pct: float = 1.0,
    ) -> dict[str, Any]:
        risk_per_unit = abs(entry - stop)
        if risk_per_unit <= 0 or not targets:
            return {"valid": False, "reason": "stop equals entry or no targets"}
        rr = [round(abs(t - entry) / risk_per_unit, 3) for t in targets]
        risk_amount = equity * risk_pct / 100
        qty = risk_amount / risk_per_unit
        return {
            "valid": rr[0] >= 1.0,
            "risk_per_unit": round(risk_per_unit, 6),
            "rr": rr,
            "best_rr": rr[0],
            "position_size": round(qty, 6),
            "risk_amount": round(risk_amount, 2),
            "notional": round(qty * entry, 2),
        }
