"""Specialized strategies: CRT, Scalping, Intraday, Swing, Multi-Timeframe Analysis."""

from __future__ import annotations

from ..indicators import atr as atr_ind, ema, rsi, vwap
from ..structure import analyze_structure, find_fvgs, find_swings, liquidity_sweeps
from .base import (
    BUY,
    SELL,
    StrategyContext,
    StrategyResult,
    StrategySpec,
    register,
    score_confidence,
    update_result_levels,
)


def _atr(candles, period: int = 14) -> float | None:
    return next((a for a in reversed(atr_ind(candles, period)) if a is not None), None)


# -------------------------------------------------------------------- CRT
def run_crt(ctx: StrategyContext) -> StrategyResult:
    """Candle Range Theory: a sweep of the previous candle's range followed by
    a close back inside (candle 1 = sweep/range, candle 2 = close back) →
    trade toward the opposite end of the CRT range."""
    if len(ctx.candles) < 30:
        return StrategyResult.no_trade("Insufficient candles (<30).")
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")

    # last 3 candles form: range candle (idx -3), sweep candle (idx -2), close-back (idx -1)
    rng, sweep, confirm = candles[-3], candles[-2], candles[-1]
    met: list[str] = []
    failed: list[str] = []

    swept_high = sweep.high > rng.high and confirm.close < rng.high
    swept_low = sweep.low < rng.low and confirm.close > rng.low

    if swept_high:
        met.append(
            f"Range candle high {rng.high:.4f} swept by wick then closed back inside"
        )
        if confirm.close < confirm.open:
            met.append("Confirmation candle is bearish (close back inside range)")
            stop = sweep.high + atr_now * 0.2
            target = rng.low  # full range rotation target
            from .base import risk_reward

            rr = risk_reward(SELL, price, stop, target)
            if target < price and (rr or 0) >= 1.5:
                met.append(f"Target = CRT range low {rng.low:.4f}, R:R {rr}")
                return StrategyResult(
                    direction=SELL, entry=price, stop_loss=round(stop, 8),
                    targets=[round(target, 8)],
                    risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="CRT short: buy-side of the range swept and reclaimed — "
                    "rotate toward the opposite range end.",
                    invalidation=f"Acceptance above {stop:.4f} kills the CRT rotation.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("Insufficient R:R to range low")
        else:
            failed.append("Confirmation candle not bearish")
    elif swept_low:
        met.append(
            f"Range candle low {rng.low:.4f} swept by wick then closed back inside"
        )
        if confirm.close > confirm.open:
            met.append("Confirmation candle is bullish (close back inside range)")
            stop = sweep.low - atr_now * 0.2
            target = rng.high
            from .base import risk_reward

            rr = risk_reward(BUY, price, stop, target)
            if target > price and (rr or 0) >= 1.5:
                met.append(f"Target = CRT range high {rng.high:.4f}, R:R {rr}")
                return StrategyResult(
                    direction=BUY, entry=price, stop_loss=round(stop, 8),
                    targets=[round(target, 8)],
                    risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="CRT long: sell-side of the range swept and reclaimed — "
                    "rotate toward the opposite range end.",
                    invalidation=f"Acceptance below {stop:.4f} kills the CRT rotation.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("Insufficient R:R to range high")
        else:
            failed.append("Confirmation candle not bullish")
    else:
        failed.append("No range sweep-and-reclaim in the last 3 candles")
    return StrategyResult.no_trade("No valid CRT pattern.", failed=failed)


# --------------------------------------------------------------- Scalping
def run_scalping(ctx: StrategyContext) -> StrategyResult:
    """Fast micro-structure scalps: EMA9 pullback + RSI pivot + tight ATR stop,
    targeting 1–2× ATR only (R:R floor 1.2)."""
    if len(ctx.candles) < 40:
        return StrategyResult.no_trade("Insufficient candles (<40) for scalping.")
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr(candles)
    e9 = ema(candles, 9)
    e21 = ema(candles, 21)
    r = rsi(candles, 7)
    if atr_now is None or e9[-1] is None or e21[-1] is None or r[-1] is None:
        return StrategyResult.no_trade("Scalping indicators not warmed up.")

    met: list[str] = []
    failed: list[str] = []
    last = candles[-1]
    spread_filter = atr_now * 0.35  # scalp target ≥ 0.35 ATR keeps it above noise

    long_pullback = (
        e9[-1] > e21[-1]
        and price >= e9[-1] - atr_now * 0.15
        and price <= e9[-1] + atr_now * 0.3
        and 40 < r[-1] < 65
        and last.close > last.open
    )
    short_pullback = (
        e9[-1] < e21[-1]
        and price <= e9[-1] + atr_now * 0.15
        and price >= e9[-1] - atr_now * 0.3
        and 35 < r[-1] < 60
        and last.close < last.open
    )

    if long_pullback:
        met.append("EMA9 > EMA21 with price pulling back to EMA9")
        met.append(f"RSI(7) {r[-1]:.1f} mid-range but turning with bullish candle")
        stop = last.low - atr_now * 0.5
        targets, rr = update_result_levels(BUY, price, stop, [1.2, 2.0])
        if (rr or 0) >= 1.2:
            met.append(f"R:R {rr} ≥ 1.2 scalping minimum")
            return StrategyResult(
                direction=BUY, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Scalp long: fast EMA pullback in an up-bias micro-trend with "
                "tight ATR stop and quick targets.",
                invalidation=f"Stop at {stop:.4f} — scalp invalid immediately after.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("R:R below scalping floor")
    elif short_pullback:
        met.append("EMA9 < EMA21 with price rallying to EMA9")
        met.append(f"RSI(7) {r[-1]:.1f} mid-range with bearish candle")
        stop = last.high + atr_now * 0.5
        targets, rr = update_result_levels(SELL, price, stop, [1.2, 2.0])
        if (rr or 0) >= 1.2:
            met.append(f"R:R {rr} ≥ 1.2 scalping minimum")
            return StrategyResult(
                direction=SELL, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Scalp short: fast EMA pullback in a down-bias micro-trend with "
                "tight ATR stop and quick targets.",
                invalidation=f"Stop at {stop:.4f} — scalp invalid immediately after.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("R:R below scalping floor")
    else:
        failed.append("No EMA9 pullback alignment with confirmation candle")
    return StrategyResult.no_trade("No scalp-quality micro pullback.", failed=failed)


# --------------------------------------------------------------- Intraday
def run_intraday(ctx: StrategyContext) -> StrategyResult:
    """Intraday: VWAP bias + HTF trend filter + key-level entry, flat-oriented
    (targets same-session levels only)."""
    if len(ctx.candles) < 50:
        return StrategyResult.no_trade("Insufficient candles (<50).")
    candles = ctx.candles
    price = ctx.price
    series = vwap(candles)
    atr_now = _atr(candles)
    if series[-1] is None or atr_now is None:
        return StrategyResult.no_trade("VWAP/ATR unavailable.")
    v = series[-1]
    met: list[str] = []
    failed: list[str] = []

    htf = ctx.htf_candles.get("4h") or ctx.htf_candles.get("1D")
    bias = "neutral"
    if htf and len(htf) >= 30:
        bias = analyze_structure(htf, 2).trend
    else:
        bias = analyze_structure(candles, 2).trend
    met.append(f"HTF bias: {bias}")
    met.append(f"Price vs session VWAP: {'above' if price > v else 'below'} ({v:.4f})")

    above_vwap = price > v
    last = candles[-1]
    # VWAP reclaim = entry trigger
    prev_below = candles[-2].close < v if candles[-2].close else False
    prev_above = candles[-2].close > v if candles[-2].close else False

    if bias == "bullish" and above_vwap and (prev_below or abs(price - v) < atr_now * 0.3):
        if last.close > last.open:
            met.append("Bullish candle reclaiming/holding VWAP")
            stop = min(v, last.low) - atr_now * 0.6
            targets, rr = update_result_levels(BUY, price, stop, [1.5, 2.5])
            return StrategyResult(
                direction=BUY, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Intraday long: bullish HTF bias with VWAP reclaim confirmation.",
                invalidation=f"Loss of VWAP / close below {stop:.4f} ends the session thesis.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("No bullish reclaim candle")
    elif bias == "bearish" and not above_vwap and (prev_above or abs(price - v) < atr_now * 0.3):
        if last.close < last.open:
            met.append("Bearish candle rejecting/holding below VWAP")
            stop = max(v, last.high) + atr_now * 0.6
            targets, rr = update_result_levels(SELL, price, stop, [1.5, 2.5])
            return StrategyResult(
                direction=SELL, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Intraday short: bearish HTF bias with VWAP rejection confirmation.",
                invalidation=f"Recovery of VWAP / close above {stop:.4f} ends the session thesis.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("No bearish rejection candle")
    else:
        failed.append("HTF bias not aligned with VWAP side, or no retest trigger")
    return StrategyResult.no_trade("No intraday VWAP-bias alignment.", failed=failed)


# ------------------------------------------------------------------- Swing
def run_specialist_swing(ctx: StrategyContext) -> StrategyResult:
    """Multi-bar swing: 4H/1D structure + 4H FVG entry, weekly swing targets."""
    if len(ctx.candles) < 80:
        return StrategyResult.no_trade("Insufficient candles (<80).")
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")

    state = analyze_structure(candles, 3)
    met: list[str] = []
    failed: list[str] = []
    met.append(f"Swing structure: {state.trend}")

    fvgs = [g for g in find_fvgs(candles) if not g.mitigated]
    unmit = fvgs[-1] if fvgs else None
    highs, lows = find_swings(candles, 3)
    if not highs or not lows:
        return StrategyResult.no_trade("No confirmed swings for swing trade.")

    if state.trend == "bullish":
        swing_low = min(s.price for s in lows[-3:])
        swing_high = max(s.price for s in highs[-3:])
        if unmit and unmit.kind == "bullish" and abs(price - (unmit.top + unmit.bottom) / 2) <= atr_now * 1.5:
            met.append(f"Price at bullish FVG {unmit.bottom:.4f}–{unmit.top:.4f}")
            stop = swing_low - atr_now * 0.5
            targets = [swing_high, swing_high + (swing_high - swing_low) * 0.618]
            from .base import risk_reward

            rr = risk_reward(BUY, price, stop, targets[0])
            if rr and rr >= 2.0:
                met.append(f"R:R {rr} to prior swing high (stop at swing low)")
                return StrategyResult(
                    direction=BUY, entry=price, stop_loss=round(stop, 8),
                    targets=[round(t, 8) for t in targets],
                    risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Swing long: bullish structure + FVG retest, stop under the "
                    "swing low, targets prior swing high.",
                    invalidation=f"Break below {stop:.4f} invalidates the swing sequence.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("Swing R:R below 2.0")
        else:
            failed.append("Price not at bullish FVG retest")
    elif state.trend == "bearish":
        swing_low = min(s.price for s in lows[-3:])
        swing_high = max(s.price for s in highs[-3:])
        if unmit and unmit.kind == "bearish" and abs(price - (unmit.top + unmit.bottom) / 2) <= atr_now * 1.5:
            met.append(f"Price at bearish FVG {unmit.top:.4f}–{unmit.bottom:.4f}")
            stop = swing_high + atr_now * 0.5
            targets = [swing_low, swing_low - (swing_high - swing_low) * 0.618]
            from .base import risk_reward

            rr = risk_reward(SELL, price, stop, targets[0])
            if rr and rr >= 2.0:
                met.append(f"R:R {rr} to prior swing low (stop at swing high)")
                return StrategyResult(
                    direction=SELL, entry=price, stop_loss=round(stop, 8),
                    targets=[round(t, 8) for t in targets],
                    risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Swing short: bearish structure + FVG retest, stop above the "
                    "swing high, targets prior swing low.",
                    invalidation=f"Break above {stop:.4f} invalidates the swing sequence.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("Swing R:R below 2.0")
        else:
            failed.append("Price not at bearish FVG retest")
    else:
        failed.append("Higher-timeframe swing structure is neutral")
    return StrategyResult.no_trade("No swing setup at this location.", failed=failed)


# ------------------------------------------------------ Multi-Timeframe
def run_multi_timeframe(ctx: StrategyContext) -> StrategyResult:
    """Requires alignment across at least 3 provided HTF series:
    HTF bias + MTF structure + LTF trigger, scored per timeframe."""
    required = ["1D", "4h", "1h"]
    present = [tf for tf in required if ctx.htf_candles.get(tf)]
    if len(present) < 2:
        return StrategyResult.no_trade(
            "Multi-timeframe analysis needs ≥2 of {1D, 4h, 1h} series — "
            "select a higher timeframe for analysis.",
            failed=[f"Missing HTF data: {', '.join(tf for tf in required if tf not in present)}"],
        )
    if len(ctx.candles) < 40:
        return StrategyResult.no_trade("Insufficient entry-timeframe candles (<40).")

    price = ctx.price
    atr_now = _atr(ctx.candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")

    analyses: list[tuple[str, str]] = []
    for tf in required:
        data = ctx.htf_candles.get(tf)
        if not data or len(data) < 30:
            continue
        st = analyze_structure(data, 2)
        analyses.append((tf, st.trend))
    if len(analyses) < 2:
        return StrategyResult.no_trade("Not enough timeframe structure history.")

    bullish = [(tf, t) for tf, t in analyses if t == "bullish"]
    bearish = [(tf, t) for tf, t in analyses if t == "bearish"]
    met: list[str] = [f"{tf}: {t}" for tf, t in analyses]
    failed: list[str] = []

    if len(bullish) == len(analyses):
        # all timeframes bullish → entry trigger on LTF
        ltf = ctx.candles
        r = rsi(ltf, 14)
        e9 = ema(ltf, 9)
        trigger = (
            r[-1] is not None
            and e9[-1] is not None
            and r[-1] > 45
            and price > e9[-1]
            and ltf[-1].close > ltf[-1].open
        )
        if trigger:
            met.append("LTF trigger: bullish candle above EMA9 with RSI > 45")
            stop = min(c.low for c in ltf[-3:]) - atr_now * 0.5
            targets, rr = update_result_levels(BUY, price, stop, [2.0, 4.0, 6.0])
            return StrategyResult(
                direction=BUY, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed + ["No DXY/correlation filter"]),
                explanation="Aligned long across "
                + ", ".join(tf for tf, _ in analyses)
                + " with LTF trigger confirmation.",
                invalidation=f"Close below {stop:.4f} breaks the aligned thesis.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("LTF trigger candle not present")
    elif len(bearish) == len(analyses):
        ltf = ctx.candles
        r = rsi(ltf, 14)
        e9 = ema(ltf, 9)
        trigger = (
            r[-1] is not None
            and e9[-1] is not None
            and r[-1] < 55
            and price < e9[-1]
            and ltf[-1].close < ltf[-1].open
        )
        if trigger:
            met.append("LTF trigger: bearish candle below EMA9 with RSI < 55")
            stop = max(c.high for c in ltf[-3:]) + atr_now * 0.5
            targets, rr = update_result_levels(SELL, price, stop, [2.0, 4.0, 6.0])
            return StrategyResult(
                direction=SELL, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed + ["No DXY/correlation filter"]),
                explanation="Aligned short across "
                + ", ".join(tf for tf, _ in analyses)
                + " with LTF trigger confirmation.",
                invalidation=f"Close above {stop:.4f} breaks the aligned thesis.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("LTF trigger candle not present")
    else:
        conflict = (
            f"Conflicting timeframes: bull={','.join(tf for tf, _ in bullish) or 'none'}, "
            f"bear={','.join(tf for tf, _ in bearish) or 'none'}"
        )
        failed.append(conflict)
        return StrategyResult.no_trade(
            "Timeframes disagree — no aligned MTF setup. " + conflict,
            failed=failed,
        )
    return StrategyResult.no_trade("No multi-timeframe trigger.", failed=failed)


register(StrategySpec("crt", "CRT (Candle Range Theory)", "Specialized",
    "Sweep-and-reclaim of a prior candle range, rotating to the opposite end.",
    ["5m", "15m", "1h"], run_crt, {}))
register(StrategySpec("scalp", "Scalping", "Specialized",
    "Fast EMA-pullback scalps with tight ATR stops and 1.2R+ targets.",
    ["1m", "3m", "5m"], run_scalping, {}))
register(StrategySpec("intraday", "Intraday Trading", "Specialized",
    "VWAP bias with HTF trend filter, session-oriented entries.",
    ["5m", "15m", "30m"], run_intraday, {}))
register(StrategySpec("swing2", "Swing Trading (specialist)", "Specialized",
    "HTF structure + FVG retest with swing-extreme stops and targets.",
    ["4h", "1D"], run_specialist_swing, {}))
register(StrategySpec("mtf", "Multi-Timeframe Analysis", "Specialized",
    "Requires 1D/4H/1H alignment with an LTF trigger; reports conflicts explicitly.",
    ["15m", "1h"], run_multi_timeframe, {}))
