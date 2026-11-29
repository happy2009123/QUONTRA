"""Price Action strategies — each with its own rule set."""

from __future__ import annotations

from ..indicators import ema, rsi, atr as atr_ind, sma
from ..structure import (
    analyze_structure,
    find_swings,
    premium_discount_zones,
    support_resistance,
)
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


# ------------------------------------------------------------------ 1. S/R
def run_support_resistance(ctx: StrategyContext) -> StrategyResult:
    candles = ctx.candles
    if len(candles) < 50:
        return StrategyResult.no_trade("Insufficient candles for S/R analysis (<50).")
    levels = support_resistance(candles, max_levels=6)
    price = ctx.price
    if not levels:
        return StrategyResult.no_trade("No reliable support/resistance clusters detected.")

    near = sorted(levels, key=lambda lv: abs(lv.price - price))[:2]
    support = next((lv for lv in near if lv.kind == "support"), None)
    resistance = next((lv for lv in near if lv.kind == "resistance"), None)
    atrs = atr_ind(candles, 14)
    atr_now = next((a for a in reversed(atrs) if a is not None), None)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    tolerance = atr_now * 0.5

    met: list[str] = []
    failed: list[str] = []
    last3 = candles[-3:]

    if support and abs(price - support.price) <= tolerance:
        met.append(
            f"Price at support {support.price:.4f} (touches={support.touches})"
        )
        # bullish rejection: last candle closes up off support
        if last3[-1].close > last3[-1].open and last3[-1].low <= support.price + tolerance:
            met.append("Bullish rejection candle at support")
            stop = min(c.low for c in last3) - atr_now * 0.25
            entry = price
            targets, rr = update_result_levels(BUY, entry, stop, [1.5, 2.5, 4.0])
            conf = score_confidence(met, failed + ["No resistance test yet"])
            return StrategyResult(
                direction=BUY,
                entry=entry,
                stop_loss=round(stop, 8),
                targets=targets,
                risk_reward=rr,
                confidence=conf,
                explanation=f"Rejection of S/R support {support.price:.4f} with "
                f"{len(met)} conditions met; R:R first target {rr}.",
                invalidation=f"Close below {stop:.4f} invalidates the support hold.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
        failed.append("No bullish rejection candle at support")

    if resistance and abs(price - resistance.price) <= tolerance:
        met.append(
            f"Price at resistance {resistance.price:.4f} (touches={resistance.touches})"
        )
        if last3[-1].close < last3[-1].open and last3[-1].high >= resistance.price - tolerance:
            met.append("Bearish rejection candle at resistance")
            stop = max(c.high for c in last3) + atr_now * 0.25
            entry = price
            targets, rr = update_result_levels(SELL, entry, stop, [1.5, 2.5, 4.0])
            conf = score_confidence(met, failed + ["No support test yet"])
            return StrategyResult(
                direction=SELL,
                entry=entry,
                stop_loss=round(stop, 8),
                targets=targets,
                risk_reward=rr,
                confidence=conf,
                explanation=f"Rejection of S/R resistance {resistance.price:.4f} with "
                f"{len(met)} conditions met.",
                invalidation=f"Close above {stop:.4f} invalidates the resistance hold.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
        failed.append("No bearish rejection candle at resistance")

    return StrategyResult.no_trade(
        "Price is not at a high-quality S/R level with confirmation.",
        failed=failed or ["Price not at a tested S/R level"],
    )


# ------------------------------------------------------- 2. Supply and Demand
def run_supply_demand(ctx: StrategyContext) -> StrategyResult:
    candles = ctx.candles
    if len(candles) < 60:
        return StrategyResult.no_trade("Insufficient candles (<60).")
    price = ctx.price
    atrs = atr_ind(candles, 14)
    atr_now = next((a for a in reversed(atrs) if a is not None), None)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")

    # Base candle = small body, then departure candle > 1.2*ATR body
    zones: list[tuple[int, str, float, float]] = []
    for i in range(3, len(candles)):
        base = candles[i - 1]
        dep = candles[i]
        base_body = abs(base.close - base.open)
        dep_body = abs(dep.close - dep.open)
        if base_body < atr_now * 0.5 and dep_body > atr_now * 1.2:
            if dep.close > dep.open:  # demand (rally from base)
                zones.append((i - 1, "demand", base.low, base.high))
            else:  # supply
                zones.append((i - 1, "supply", base.low, base.high))
    zones = [z for z in zones if len(candles) - z[0] <= 80]

    met: list[str] = []
    failed: list[str] = []
    # freshest zone that price has not traded back into since formation
    fresh = None
    for idx, kind, lo, hi in reversed(zones):
        touched = False
        for c in candles[idx + 3 :]:
            if kind == "demand" and c.low <= hi:
                touched = True
                break
            if kind == "supply" and c.high >= lo:
                touched = True
                break
        if not touched:
            fresh = (idx, kind, lo, hi)
            break
    if fresh is None:
        return StrategyResult.no_trade(
            "No fresh (unmitigated) supply/demand zone near price.",
            failed=["All zones already mitigated"],
        )

    _, kind, lo, hi = fresh
    dist = abs(price - ((lo + hi) / 2))
    if dist > atr_now * 1.5:
        return StrategyResult.no_trade(
            f"Nearest {kind} zone is {dist:.4f} away (>1.5 ATR) — not actionable.",
            failed=[f"{kind.capitalize()} zone out of reach"],
        )

    last = candles[-1]
    if kind == "demand" and price <= hi and price >= lo:
        met.append(f"Price inside demand zone {lo:.4f}–{hi:.4f}")
        if last.close > last.open:
            met.append("Bullish candle reacting from zone")
            stop = lo - atr_now * 0.2
            targets, rr = update_result_levels(BUY, price, stop, [2.0, 3.5, 5.0])
            return StrategyResult(
                direction=BUY,
                entry=price,
                stop_loss=round(stop, 8),
                targets=targets,
                risk_reward=rr,
                confidence=score_confidence(met, failed + ["Zone not yet retested cleanly"]),
                explanation="Long from fresh demand zone with bullish reaction candle.",
                invalidation=f"Close below {stop:.4f} means demand failed.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
        failed.append("Reaction candle is not bullish")
    elif kind == "supply" and price >= lo and price <= hi:
        met.append(f"Price inside supply zone {lo:.4f}–{hi:.4f}")
        if last.close < last.open:
            met.append("Bearish candle reacting from zone")
            stop = hi + atr_now * 0.2
            targets, rr = update_result_levels(SELL, price, stop, [2.0, 3.5, 5.0])
            return StrategyResult(
                direction=SELL,
                entry=price,
                stop_loss=round(stop, 8),
                targets=targets,
                risk_reward=rr,
                confidence=score_confidence(met, failed + ["Zone not yet retested cleanly"]),
                explanation="Short from fresh supply zone with bearish reaction candle.",
                invalidation=f"Close above {stop:.4f} means supply failed.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
        failed.append("Reaction candle is not bearish")
    else:
        failed.append("Price not inside a fresh zone")

    return StrategyResult.no_trade("No tradeable supply/demand reaction.", failed=failed)


# ----------------------------------------------------- 3. Breakout & Retest
def run_breakout_retest(ctx: StrategyContext) -> StrategyResult:
    candles = ctx.candles
    if len(candles) < 60:
        return StrategyResult.no_trade("Insufficient candles (<60).")
    price = ctx.price
    atrs = atr_ind(candles, 14)
    atr_now = next((a for a in reversed(atrs) if a is not None), None)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")

    lookback = 40
    highs, lows = find_swings(candles, 2)
    if not highs or not lows:
        return StrategyResult.no_trade("No swing points for breakout levels.")

    # breakout level = strongest recent swing
    pivot_high = max(highs[-4:], key=lambda s: s.price).price if highs else None
    pivot_low = min(lows[-4:], key=lambda s: s.price).price if lows else None
    if pivot_high is None or pivot_low is None:
        return StrategyResult.no_trade("Missing pivot levels.")

    met: list[str] = []
    failed: list[str] = []

    # 1) breakout candle: close beyond level with body > 0.6*range
    broke_up = False
    broke_down = False
    for i in range(max(1, len(candles) - 8), len(candles) - 1):
        c = candles[i]
        if pivot_high and c.close > pivot_high and abs(c.close - c.open) > (c.high - c.low) * 0.6:
            broke_up = True
            breakout_idx = i
        if pivot_low and c.close < pivot_low and abs(c.close - c.open) > (c.high - c.low) * 0.6:
            broke_down = True
            breakout_idx = i

    last = candles[-1]
    # 2) retest: current price back at/near the broken level
    if broke_up and pivot_high:
        near_level = abs(price - pivot_high) <= atr_now * 0.6
        retest_hold = last.close >= pivot_high - atr_now * 0.3
        if not near_level:
            return StrategyResult.no_trade(
                "Bullish breakout but no retest yet — wait for pullback to "
                f"{pivot_high:.4f}.",
                failed=["Retest of broken level not present"],
            )
        met.append(f"Broke swing high {pivot_high:.4f} with strong body")
        met.append(f"Retesting breakout level (price {price:.4f})")
        if retest_hold:
            met.append("Retest holding above broken level")
            stop = pivot_low if pivot_low < price else price - atr_now
            targets, rr = update_result_levels(BUY, price, stop, [1.5, 2.5, 4.0])
            return StrategyResult(
                direction=BUY,
                entry=price,
                stop_loss=round(stop, 8),
                targets=targets,
                risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Long on successful retest of upward breakout.",
                invalidation=f"Re-entry below {stop:.4f} fails the retest.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
        failed.append("Retest candle closing back inside range")

    if broke_down and pivot_low:
        near_level = abs(price - pivot_low) <= atr_now * 0.6
        if not near_level:
            return StrategyResult.no_trade(
                "Bearish breakout but no retest yet — wait for pullback to "
                f"{pivot_low:.4f}.",
                failed=["Retest of broken level not present"],
            )
        met.append(f"Broke swing low {pivot_low:.4f} with strong body")
        met.append(f"Retesting breakout level (price {price:.4f})")
        if last.close <= pivot_low + atr_now * 0.3:
            met.append("Retest rejected back below broken level")
            stop = pivot_high if pivot_high > price else price + atr_now
            targets, rr = update_result_levels(SELL, price, stop, [1.5, 2.5, 4.0])
            return StrategyResult(
                direction=SELL,
                entry=price,
                stop_loss=round(stop, 8),
                targets=targets,
                risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Short on successful retest of downward breakout.",
                invalidation=f"Close above {stop:.4f} fails the retest.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
        failed.append("Retest candle closing back above broken level")

    return StrategyResult.no_trade(
        "No confirmed breakout-and-retest structure.", failed=failed
    )


# ------------------------------------------------------- 4. Trend Following
def run_trend_following(ctx: StrategyContext) -> StrategyResult:
    candles = ctx.candles
    if len(candles) < 100:
        return StrategyResult.no_trade("Insufficient candles for trend analysis (<100).")
    price = ctx.price
    e20 = ema(candles, 20)
    e50 = ema(candles, 50)
    e200 = ema(candles, 100)  # 100 usable proxy when history is limited
    if e20[-1] is None or e50[-1] is None:
        return StrategyResult.no_trade("EMA windows not warmed up.")
    atrs = atr_ind(candles, 14)
    atr_now = next((a for a in reversed(atrs) if a is not None), None)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")

    met: list[str] = []
    failed: list[str] = []
    aligned_up = e20[-1] > e50[-1]
    aligned_down = e20[-1] < e50[-1]
    e200_val = e200[-1] if e20[-1] is not None else None
    slope = (e20[-1] - e20[-11]) if e20[-11] is not None else 0

    if aligned_up and slope > 0:
        met.append("EMA20 > EMA50 with rising EMA20 slope")
        if e200_val is not None:
            (met if price > e200_val else failed).append(
                "Price above long EMA" if price > e200_val else "Price below long EMA"
            )
        # pullback entry: price touched EMA20 zone and closed back above
        last = candles[-1]
        touched = min(c.low for c in candles[-4:]) <= e20[-1] * (1 + 0.001) and max(
            c.high for c in candles[-4:])
        # simpler: price within 0.5 ATR of rising EMA20
        if abs(price - e20[-1]) <= atr_now * 0.7 and last.close > e20[-1]:
            met.append("Pullback to rising EMA20 holding as dynamic support")
            stop = min(c.low for c in candles[-3:]) - atr_now * 0.3
            targets, rr = update_result_levels(BUY, price, stop, [2.0, 3.0, 5.0])
            if (rr or 0) >= (ctx.params.get("min_rr", 2.0) or 2.0):
                met.append(f"R:R {rr} ≥ required minimum")
                return StrategyResult(
                    direction=BUY,
                    entry=price,
                    stop_loss=round(stop, 8),
                    targets=targets,
                    risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Uptrend continuation: EMA stack aligned, pullback to "
                    "dynamic support with bullish close.",
                    invalidation=f"Close below {stop:.4f} breaks the trend structure.",
                    conditions_met=met,
                    conditions_failed=failed,
                    setup_exists=True,
                )
            failed.append(f"R:R {rr} below minimum")
        else:
            failed.append("No pullback to EMA20 support")
    elif aligned_down and slope < 0:
        met.append("EMA20 < EMA50 with falling EMA20 slope")
        last = candles[-1]
        if abs(price - e20[-1]) <= atr_now * 0.7 and last.close < e20[-1]:
            met.append("Rally to falling EMA20 rejected as dynamic resistance")
            stop = max(c.high for c in candles[-3:]) + atr_now * 0.3
            targets, rr = update_result_levels(SELL, price, stop, [2.0, 3.0, 5.0])
            if (rr or 0) >= 2.0:
                met.append(f"R:R {rr} ≥ required minimum")
                return StrategyResult(
                    direction=SELL,
                    entry=price,
                    stop_loss=round(stop, 8),
                    targets=targets,
                    risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Downtrend continuation: EMA stack aligned down, "
                    "rally rejected at EMA20.",
                    invalidation=f"Close above {stop:.4f} breaks the trend structure.",
                    conditions_met=met,
                    conditions_failed=failed,
                    setup_exists=True,
                )
            failed.append(f"R:R {rr} below minimum")
        else:
            failed.append("No pullback to EMA20 resistance")
    else:
        failed.append("EMA alignment does not confirm a directional trend")

    return StrategyResult.no_trade("No confirmed trend-following entry.", failed=failed)


# ----------------------------------------------------- 5. Market Structure
def run_market_structure(ctx: StrategyContext) -> StrategyResult:
    candles = ctx.candles
    if len(candles) < 40:
        return StrategyResult.no_trade("Insufficient candles (<40).")
    state = analyze_structure(candles, 2)
    price = ctx.price
    atrs = atr_ind(candles, 14)
    atr_now = next((a for a in reversed(atrs) if a is not None), None)
    if atr_now is None or state.last_event is None:
        return StrategyResult.no_trade("No structure event (BOS/CHOCH) detected.")

    ev = state.last_event
    recent = len(candles) - ev.index <= 6
    met: list[str] = []
    failed: list[str] = []
    if not recent:
        return StrategyResult.no_trade(
            f"Last structure event ({ev.kind} {ev.direction}) is stale "
            f"({len(candles) - ev.index} bars ago).",
            failed=["Structure event not recent"],
        )

    met.append(
        f"{ev.kind} {ev.direction} at {ev.level:.4f} ({len(candles) - ev.index} bars ago)"
    )
    met.append(f"Swing count bias: {state.trend}")

    if ev.direction == "bullish":
        # entry = retest of the broken level
        if abs(price - ev.level) <= atr_now * 1.0 or price > ev.level:
            met.append("Price at/above breakout level")
            last = candles[-1]
            if last.close > last.open or price > ev.level:
                met.append("Bullish control after structure break")
                stop = ev.level - atr_now * 0.5
                targets, rr = update_result_levels(BUY, price, stop, [1.5, 2.5, 4.0])
                return StrategyResult(
                    direction=BUY,
                    entry=price,
                    stop_loss=round(stop, 8),
                    targets=targets,
                    risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation=f"Long after {ev.kind} to the upside; structure now "
                    f"{'bullish' if state.trend == 'bullish' else 'shifting'}.",
                    invalidation=f"Re-entry below {stop:.4f} negates the structure break.",
                    conditions_met=met,
                    conditions_failed=failed,
                    setup_exists=True,
                )
            failed.append("No bullish confirmation after break")
        else:
            failed.append("Price extended away from break level")
    else:
        if abs(price - ev.level) <= atr_now * 1.0 or price < ev.level:
            met.append("Price at/below breakdown level")
            last = candles[-1]
            if last.close < last.open or price < ev.level:
                met.append("Bearish control after structure break")
                stop = ev.level + atr_now * 0.5
                targets, rr = update_result_levels(SELL, price, stop, [1.5, 2.5, 4.0])
                return StrategyResult(
                    direction=SELL,
                    entry=price,
                    stop_loss=round(stop, 8),
                    targets=targets,
                    risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation=f"Short after {ev.kind} to the downside; structure now "
                    f"{'bearish' if state.trend == 'bearish' else 'shifting'}.",
                    invalidation=f"Re-entry above {stop:.4f} negates the structure break.",
                    conditions_met=met,
                    conditions_failed=failed,
                    setup_exists=True,
                )
            failed.append("No bearish confirmation after break")
        else:
            failed.append("Price extended away from break level")

    return StrategyResult.no_trade("Structure break without actionable entry.", failed=failed)


# -------------------------------------------------------- 6. Swing Trading
def run_swing(ctx: StrategyContext) -> StrategyResult:
    candles = ctx.candles
    if len(candles) < 80:
        return StrategyResult.no_trade("Insufficient candles for swing analysis (<80).")
    price = ctx.price
    highs, lows = find_swings(candles, 3)
    if len(highs) < 2 or len(lows) < 2:
        return StrategyResult.no_trade("Not enough confirmed swings for swing trade.")
    atrs = atr_ind(candles, 14)
    atr_now = next((a for a in reversed(atrs) if a is not None), None)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")

    recent_high = max(s.price for s in highs[-3:])
    recent_low = min(s.price for s in lows[-3:])
    last_low = lows[-1].price
    last_high = highs[-1].price
    met: list[str] = []
    failed: list[str] = []

    # long: higher low forming near range bottom
    if state_is_up(highs, lows) and abs(price - last_low) <= atr_now * 1.2:
        met.append(f"Higher-low swing at {last_low:.4f} within 1.2 ATR")
        met.append("Higher highs & higher lows sequence intact")
        stop = last_low - atr_now * 0.4
        targets = [recent_high, recent_high + atr_now * 2]
        from .base import risk_reward

        rr = risk_reward(BUY, price, stop, targets[0])
        if targets[0] > price and (rr or 0) >= 1.5:
            met.append(f"First target = prior swing high {recent_high:.4f}, R:R {rr}")
            return StrategyResult(
                direction=BUY,
                entry=price,
                stop_loss=round(stop, 8),
                targets=[round(t, 8) for t in targets],
                risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Long swing entry at higher-low support inside an uptrend.",
                invalidation=f"Break below {stop:.4f} invalidates the higher-low.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
        failed.append("Swing target offers insufficient R:R")
    elif not state_is_up(highs, lows) and abs(price - last_high) <= atr_now * 1.2:
        met.append(f"Lower-high swing at {last_high:.4f} within 1.2 ATR")
        met.append("Lower highs & lower lows sequence intact")
        stop = last_high + atr_now * 0.4
        targets = [recent_low, recent_low - atr_now * 2]
        from .base import risk_reward

        rr = risk_reward(SELL, price, stop, targets[0])
        if targets[0] < price and (rr or 0) >= 1.5:
            met.append(f"First target = prior swing low {recent_low:.4f}, R:R {rr}")
            return StrategyResult(
                direction=SELL,
                entry=price,
                stop_loss=round(stop, 8),
                targets=[round(t, 8) for t in targets],
                risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Short swing entry at lower-high resistance inside a downtrend.",
                invalidation=f"Break above {stop:.4f} invalidates the lower-high.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
        failed.append("Swing target offers insufficient R:R")
    else:
        failed.append("Price not at an actionable swing extreme")

    return StrategyResult.no_trade("No swing-trade location today.", failed=failed)


def state_is_up(highs, lows) -> bool:
    if len(highs) < 2 or len(lows) < 2:
        return False
    hh = highs[-1].price > highs[-2].price
    hl = lows[-1].price > lows[-2].price
    return hh and hl


# ------------------------------------------------------- 7. Momentum Trading
def run_momentum(ctx: StrategyContext) -> StrategyResult:
    candles = ctx.candles
    if len(candles) < 60:
        return StrategyResult.no_trade("Insufficient candles (<60).")
    price = ctx.price
    atrs = atr_ind(candles, 14)
    atr_now = next((a for a in reversed(atrs) if a is not None), None)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    rs = rsi(candles, 14)
    e10 = ema(candles, 10)
    if rs[-1] is None or e10[-1] is None:
        return StrategyResult.no_trade("Indicators not warmed up.")

    met: list[str] = []
    failed: list[str] = []
    body = candles[-1].close - candles[-1].open
    avg_body = sum(abs(c.close - c.open) for c in candles[-20:]) / 20

    rising = all(
        candles[-i].close > candles[-i - 1].close for i in range(1, 4)
    )
    falling = all(
        candles[-i].close < candles[-i - 1].close for i in range(1, 4)
    )

    if rising and body > avg_body * 1.3:
        met.append("3 consecutive up closes")
        met.append(f"Latest body {abs(body):.4f} > 1.3× 20-bar average body")
        if rs[-1] > 55:
            met.append(f"RSI {rs[-1]:.1f} > 55 (bullish momentum)")
        else:
            failed.append(f"RSI {rs[-1]:.1f} ≤ 55")
        if price > e10[-1]:
            met.append("Price above EMA10")
        else:
            failed.append("Price below EMA10")
        if len(failed) <= 1:
            stop = candles[-1].low - atr_now * 0.3
            targets, rr = update_result_levels(BUY, price, stop, [1.5, 2.5, 4.0])
            return StrategyResult(
                direction=BUY,
                entry=price,
                stop_loss=round(stop, 8),
                targets=targets,
                risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Momentum long: sustained up-closes, expanding bodies, RSI "
                "confirming strength.",
                invalidation=f"Close below {stop:.4f} ends the momentum leg.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
    elif falling and body < -avg_body * 1.3:
        met.append("3 consecutive down closes")
        met.append(f"Latest body {abs(body):.4f} > 1.3× 20-bar average body")
        if rs[-1] < 45:
            met.append(f"RSI {rs[-1]:.1f} < 45 (bearish momentum)")
        else:
            failed.append(f"RSI {rs[-1]:.1f} ≥ 45")
        if price < e10[-1]:
            met.append("Price below EMA10")
        else:
            failed.append("Price above EMA10")
        if len(failed) <= 1:
            stop = candles[-1].high + atr_now * 0.3
            targets, rr = update_result_levels(SELL, price, stop, [1.5, 2.5, 4.0])
            return StrategyResult(
                direction=SELL,
                entry=price,
                stop_loss=round(stop, 8),
                targets=targets,
                risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Momentum short: sustained down-closes, expanding bodies, RSI "
                "confirming weakness.",
                invalidation=f"Close above {stop:.4f} ends the momentum leg.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
    else:
        failed.append("No sustained 3-bar directional momentum")

    return StrategyResult.no_trade("No momentum impulse conditions met.", failed=failed)


# -------------------------------------------------------- 8. Mean Reversion
def run_mean_reversion(ctx: StrategyContext) -> StrategyResult:
    candles = ctx.candles
    if len(candles) < 60:
        return StrategyResult.no_trade("Insufficient candles (<60).")
    price = ctx.price
    rs = rsi(candles, 14)
    sma20 = sma(candles, 20)
    if rs[-1] is None or sma20[-1] is None:
        return StrategyResult.no_trade("Indicators not warmed up.")
    atrs = atr_ind(candles, 14)
    atr_now = next((a for a in reversed(atrs) if a is not None), None)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")

    deviation = price - sma20[-1]
    z = deviation / atr_now if atr_now else 0
    met: list[str] = []
    failed: list[str] = []
    oversold = rs[-1] < 30
    overbought = rs[-1] > 70

    if oversold and z < -1.0:
        met.append(f"RSI {rs[-1]:.1f} < 30 (oversold)")
        met.append(f"Price {z:.2f} ATR below 20-SMA (stretched)")
        # confirmation: bullish close or bullish engulf
        last, prev = candles[-1], candles[-2]
        confirm = last.close > last.open or (last.close > prev.open and last.open < prev.close)
        if confirm:
            met.append("Bullish reversal confirmation candle")
            stop = min(last.low, prev.low) - atr_now * 0.3
            targets, rr = update_result_levels(BUY, price, stop, [1.0, 2.0, 3.0])
            return StrategyResult(
                direction=BUY,
                entry=price,
                stop_loss=round(stop, 8),
                targets=targets,
                risk_reward=rr,
                confidence=score_confidence(met, failed + ["No multi-timeframe filter"]),
                explanation="Mean-reversion long: price stretched to oversold extremes "
                "with reversal confirmation, targeting the mean (20-SMA).",
                invalidation=f"Close below {stop:.4f} means extension continues.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
        failed.append("No bullish reversal confirmation")
    elif overbought and z > 1.0:
        met.append(f"RSI {rs[-1]:.1f} > 70 (overbought)")
        met.append(f"Price {z:.2f} ATR above 20-SMA (stretched)")
        last, prev = candles[-1], candles[-2]
        confirm = last.close < last.open or (last.close < prev.open and last.open > prev.close)
        if confirm:
            met.append("Bearish reversal confirmation candle")
            stop = max(last.high, prev.high) + atr_now * 0.3
            targets, rr = update_result_levels(SELL, price, stop, [1.0, 2.0, 3.0])
            return StrategyResult(
                direction=SELL,
                entry=price,
                stop_loss=round(stop, 8),
                targets=targets,
                risk_reward=rr,
                confidence=score_confidence(met, failed + ["No multi-timeframe filter"]),
                explanation="Mean-reversion short: price stretched to overbought extremes "
                "with reversal confirmation, targeting the mean (20-SMA).",
                invalidation=f"Close above {stop:.4f} means extension continues.",
                conditions_met=met,
                conditions_failed=failed,
                setup_exists=True,
            )
        failed.append("No bearish reversal confirmation")
    else:
        failed.append("RSI/z-score not at extension thresholds")

    return StrategyResult.no_trade(
        "Price not at a statistical extreme for mean reversion.", failed=failed
    )


register(StrategySpec("sr", "Support and Resistance", "Price Action",
    "Trade reactions at clustered swing highs/lows with candle confirmation.",
    ["15m", "30m", "1h", "4h", "1D"], run_support_resistance,
    {"tolerance_atr": 0.5}))

register(StrategySpec("sd", "Supply and Demand", "Price Action",
    "Trade from fresh base/departure zones that have not been mitigated.",
    ["15m", "30m", "1h", "4h"], run_supply_demand,
    {"zone_fresh_bars": 40}))

register(StrategySpec("brk", "Breakout and Retest", "Price Action",
    "Enter after a structural level breaks with displacement and retests.",
    ["15m", "1h", "4h", "1D"], run_breakout_retest, {}))

register(StrategySpec("trend", "Trend Following", "Price Action",
    "EMA-aligned trend trades on pullbacks to dynamic support/resistance.",
    ["30m", "1h", "4h", "1D"], run_trend_following, {"min_rr": 2.0}))

register(StrategySpec("mstruct", "Market Structure", "Price Action",
    "Trade BOS/CHOCH structure breaks with confirmation at the break level.",
    ["15m", "1h", "4h", "1D"], run_market_structure, {}))

register(StrategySpec("swing", "Swing Trading", "Price Action",
    "Enter at confirmed higher-lows/lower-highs toward the opposite swing extreme.",
    ["1h", "4h", "1D"], run_swing, {}))

register(StrategySpec("momentum", "Momentum Trading", "Price Action",
    "Enter on expanding-body directional sequences confirmed by RSI.",
    ["5m", "15m", "30m", "1h"], run_momentum, {}))

register(StrategySpec("meanrev", "Mean Reversion", "Price Action",
    "Fade statistical extensions beyond the mean with reversal confirmation.",
    ["15m", "30m", "1h"], run_mean_reversion, {}))
