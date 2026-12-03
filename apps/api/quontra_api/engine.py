"""AI chart-analysis engine.

Pipeline: validate data → identify trend/structure → detect S/R, liquidity,
patterns → compute indicators → apply the selected strategy's deterministic
rules → validate entry → compute stop/targets/RR → produce signal + explanation.

The deterministic strategy engine owns all trading rules. The AI explainer
(see ai_explainer.py) only translates verified results into prose and can
never invent prices or override failed conditions.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from .marketdata import (
    TIMEFRAME_SECONDS,
    Candle,
    DataNotConfigured,
    Market,
    MarketDataError,
    MarketDataService,
    validate_candles,
)
from .strategies import get_strategy, run_strategy
from .strategies.base import HOLD, NO_TRADE, BUY, SELL, StrategyContext
from .structure import (
    analyze_structure,
    find_fvgs,
    liquidity_zones,
    premium_discount_zones,
    support_resistance,
)
from .indicators import rsi, ema

# Timeframe hierarchy for multi-timeframe analysis (larger → smaller)
MTF_ORDER = ["1D", "4h", "1h", "15m", "5m"]


@dataclass
class AnalysisResult:
    signal: dict[str, Any]
    timeframe_analysis: list[dict[str, Any]] = field(default_factory=list)
    conflicts: list[str] = field(default_factory=list)
    data_freshness_ms: int = 0
    generated_at: str = ""
    market_status: dict[str, Any] | None = None
    levels: dict[str, Any] = field(default_factory=dict)


class AnalysisEngine:
    def __init__(self, market_data: MarketDataService) -> None:
        self.md = market_data

    async def analyze(
        self,
        market: Market | str,
        symbol: str,
        strategy_key: str,
        timeframe: str,
        *,
        params: dict[str, Any] | None = None,
        htf_timeframes: list[str] | None = None,
        existing_position: str | None = None,
        include_mtf: bool = True,
    ) -> AnalysisResult:
        """Run the full analysis pipeline. Raises MarketDataError/DataNotConfigured
        when market data cannot be trusted — a signal is never produced from
        stale or invalid data."""
        if timeframe not in TIMEFRAME_SECONDS:
            raise MarketDataError(f"Unsupported timeframe: {timeframe}")
        spec = get_strategy(strategy_key)
        if spec is None:
            raise MarketDataError(f"Unknown strategy: {strategy_key}")

        # 1-2. fetch + validate data (freshness, ordering, OHLC sanity)
        t0 = time.time()
        candles = await self.md.candles(market, symbol, timeframe, limit=400)
        if not candles:
            raise MarketDataError("Empty candle series")
        # exact validation with timeframe awareness
        newest_age_ms = int((t0 - candles[-1].time) * 1000)
        if newest_age_ms > TIMEFRAME_SECONDS[timeframe] * 2 * 1000 + 60_000:
            # closed sessions end on an old candle — allowed only when the
            # market itself reports closed (crypto is 24/7 and never hits this)
            market_open = True
            try:
                market_open = (await self.md.status(market)).open
            except MarketDataError:
                pass
            if market_open:
                raise MarketDataError(
                    f"Stale data: newest candle is {newest_age_ms}ms old"
                )

        # optional quote for live price context
        price: float | None = None
        quote = None
        try:
            quote = await self.md.quote(market, symbol)
            if quote.timestamp_ms and quote.last > 0:
                price = quote.last
                if time.time() * 1000 - quote.timestamp_ms > 5 * 60_000:
                    quote.stale = True
        except (MarketDataError, DataNotConfigured):
            quote = None

        # 3-4. trend & structure (local, deterministic)
        structure = analyze_structure(candles, 2)

        # 5-6. support/resistance + liquidity zones
        levels = support_resistance(candles, max_levels=6)
        zones = liquidity_zones(candles)
        fvg_list = [g for g in find_fvgs(candles) if not g.mitigated][-5:]
        pd_zone = premium_discount_zones(candles)

        # 7. indicators snapshot (context for explanations, not signal rules)
        rsi_now = next((v for v in reversed(rsi(candles, 14)) if v is not None), None)
        e20_now = next((v for v in reversed(ema(candles, 20)) if v is not None), None)

        # 8-10. apply the strategy's own rules
        htf_candles: dict[str, list[Candle]] = {}
        for tf in htf_timeframes or []:
            if tf == timeframe:
                continue
            if tf not in TIMEFRAME_SECONDS:
                continue
            try:
                htf_candles[tf] = await self.md.candles(
                    market, symbol, tf, limit=300
                )
            except MarketDataError:
                continue  # strategy handles missing HTF data itself

        ctx = StrategyContext(
            candles=candles,
            timeframe=timeframe,
            symbol=symbol,
            market=market if isinstance(market, str) else market.value,
            htf_candles=htf_candles,
            params=params or {},
            existing_position=existing_position,
            last_price=price,
        )
        result = run_strategy(strategy_key, ctx)

        # 14-15. assemble signal + explanation fields
        signal: dict[str, Any] = {
            "id": str(uuid.uuid4()),
            "instrument": symbol,
            "market": market if isinstance(market, str) else market.value,
            "strategy": strategy_key,
            "strategy_name": spec.name,
            "direction": result.direction,
            "entry": result.entry,
            "stop_loss": result.stop_loss,
            "targets": result.targets,
            "risk_reward": result.risk_reward,
            "confidence": result.confidence,
            "timeframe": timeframe,
            "created_at": time.strftime(
                "%Y-%m-%dT%H:%M:%SZ", time.gmtime()
            ),
            "explanation": result.explanation,
            "invalidation": result.invalidation,
            "conditions_met": result.conditions_met,
            "conditions_failed": result.conditions_failed,
            "status": "active"
            if result.direction in (BUY, SELL)
            else ("active" if result.direction == HOLD else "expired"),
            "setup_exists": result.setup_exists,
            "last_price": price,
        }

        # context block for UI/AI explainer (never used to alter rules)
        signal["context"] = {
            "trend": structure.trend,
            "structure_bias": structure.bias,
            "last_structure_event": (
                {
                    "kind": structure.last_event.kind,
                    "direction": structure.last_event.direction,
                    "level": structure.last_event.level,
                    "bars_ago": len(candles) - structure.last_event.index,
                }
                if structure.last_event
                else None
            ),
            "support_resistance": [
                {"level": round(lv.price, 8), "kind": lv.kind, "touches": lv.touches}
                for lv in levels
            ],
            "liquidity_zones": zones[:6],
            "unmitigated_fvgs": [
                {"kind": g.kind, "top": g.top, "bottom": g.bottom, "index": g.index}
                for g in fvg_list
            ],
            "premium_discount": pd_zone,
            "rsi_14": rsi_now,
            "ema_20": e20_now,
            "quote": quote.to_dict() if quote else None,
            "bars": len(candles),
        }

        mtf: list[dict[str, Any]] = []
        conflicts: list[str] = []
        if include_mtf:
            mtf, conflicts = await self._multi_timeframe(
                market, symbol, timeframe, candles, price
            )

        status = None
        try:
            status = (await self.md.status(market)).to_dict()
        except MarketDataError:
            status = None

        return AnalysisResult(
            signal=signal,
            timeframe_analysis=mtf,
            conflicts=conflicts,
            data_freshness_ms=newest_age_ms,
            generated_at=signal["created_at"],
            market_status=status,
            levels={
                "support_resistance": [
                    {"level": round(lv.price, 8), "kind": lv.kind}
                    for lv in levels
                ],
                "premium_discount": pd_zone,
            },
        )

    async def _multi_timeframe(
        self,
        market: Market | str,
        symbol: str,
        primary: str,
        primary_candles: list[Candle],
        price: float | None,
    ) -> tuple[list[dict[str, Any]], list[str]]:
        """Analyze the hierarchy of timeframes above and including the primary
        and report alignment/conflicts separately per timeframe."""
        analysis: list[dict[str, Any]] = []
        conflicts: list[str] = []
        selected = [tf for tf in MTF_ORDER if _tf_rank(tf) >= _tf_rank(primary)]
        for tf in selected:
            candles = primary_candles if tf == primary else None
            if candles is None:
                try:
                    candles = await self.md.candles(market, symbol, tf, limit=250)
                except MarketDataError as exc:
                    analysis.append(
                        {
                            "timeframe": tf,
                            "trend": "unknown",
                            "structure": "data unavailable",
                            "bias": "none",
                            "notes": [str(exc)],
                        }
                    )
                    conflicts.append(f"{tf}: data unavailable ({exc})")
                    continue
            st = analyze_structure(candles, 2)
            rsi_now = next(
                (v for v in reversed(rsi(candles, 14)) if v is not None), None
            )
            notes: list[str] = []
            if st.last_event:
                ev = st.last_event
                notes.append(
                    f"last {ev.kind} {ev.direction} at {ev.level:.6f} "
                    f"({len(candles) - ev.index} bars ago)"
                )
            if rsi_now is not None:
                notes.append(f"RSI14 {rsi_now:.1f}")
            analysis.append(
                {
                    "timeframe": tf,
                    "trend": st.trend,
                    "structure": st.trend,
                    "bias": st.bias,
                    "notes": notes,
                }
            )

        # conflict detection between consecutive timeframes
        known = [a for a in analysis if a["trend"] in ("bullish", "bearish")]
        for i in range(len(known) - 1):
            a, b = known[i], known[i + 1]
            if a["trend"] != b["trend"]:
                conflicts.append(
                    f"{a['timeframe']} is {a['trend']} while {b['timeframe']} is {b['trend']} — "
                    "higher timeframe direction may override the lower setup."
                )
        return analysis, conflicts


def _tf_rank(tf: str) -> int:
    return TIMEFRAME_SECONDS.get(tf, 0)


def position_management_view(result_direction: str, has_position: bool) -> str:
    """Clarifies HOLD vs NO TRADE semantics.

    HOLD: an existing position should stay open per the strategy rules.
    NO TRADE: no position exists and no valid entry setup is present.
    """
    if result_direction == HOLD and not has_position:
        return NO_TRADE
    return result_direction
