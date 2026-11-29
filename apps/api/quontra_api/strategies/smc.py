"""Smart Money Concepts (ICT/SMC) strategies — distinct rule sets each."""

from __future__ import annotations

from ..indicators import atr as atr_ind, ema
from ..structure import (
    analyze_structure,
    find_fvgs,
    find_order_blocks,
    find_swings,
    liquidity_sweeps,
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


def _need(ctx: StrategyContext, n: int) -> StrategyResult | None:
    if len(ctx.candles) < n:
        return StrategyResult.no_trade(f"Insufficient candles (<{n}).")
    return None


def _atr_now(candles) -> float | None:
    return next((a for a in reversed(atr_ind(candles, 14)) if a is not None), None)


# ------------------------------------------------------------ 1. ICT / SMC
def run_ict_smc(ctx: StrategyContext) -> StrategyResult:
    """Composite ICT model: HTF bias -> liquidity sweep -> displacement -> FVG entry."""
    err = _need(ctx, 80)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr_now(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")

    met: list[str] = []
    failed: list[str] = []

    # 1. bias from HTF structure if available, else local structure
    bias_src = ctx.htf_candles.get("4h") or ctx.htf_candles.get("1D") or candles
    htf_state = analyze_structure(bias_src, 2) if len(bias_src) >= 30 else None
    bias = htf_state.trend if htf_state and htf_state.trend != "neutral" else \
        analyze_structure(candles, 2).trend
    met.append(f"HTF bias: {bias}")

    # 2. liquidity sweep in last 10 bars
    sweeps = [s for s in liquidity_sweeps(candles, 20) if len(candles) - s["index"] <= 10]
    if not sweeps:
        return StrategyResult.no_trade(
            "No liquidity sweep in the last 10 bars — ICT entry requires a stop hunt.",
            failed=["Liquidity sweep missing"],
        )
    latest = sweeps[-1]
    sweep_bull = latest["kind"] == "buy-side"  # swept lows → potential long
    met.append(
        f"Liquidity sweep {latest['kind']} at {latest['level']:.4f} "
        f"({len(candles) - latest['index']} bars ago)"
    )

    # 3. displacement candle after sweep
    disp_idx = None
    for i in range(latest["index"] + 1, len(candles)):
        body = abs(candles[i].close - candles[i].open)
        if body > atr_now * 1.3:
            disp_idx = i
            disp_bull = candles[i].close > candles[i].open
            break
    if disp_idx is None:
        return StrategyResult.no_trade(
            "Sweep detected but no displacement candle yet — wait for the impulse.",
            failed=["Displacement after sweep missing"],
        )
    met.append(f"Displacement candle at bar {disp_idx} (body > 1.3 ATR)")

    # 4. FVG formed by displacement
    fvgs = [g for g in find_fvgs(candles) if not g.mitigated and g.index >= disp_idx - 2]
    if not fvgs:
        return StrategyResult.no_trade(
            "Displacement did not leave an unmitigated FVG.",
            failed=["No FVG to enter on"],
        )
    zone = fvgs[-1]

    if sweep_bull and disp_bull and bias in ("bullish", "neutral"):
        entry = (zone.top + zone.bottom) / 2
        if abs(price - entry) > atr_now * 2:
            return StrategyResult.no_trade(
                f"Long setup valid but price is {abs(price - entry):.4f} from the FVG "
                "(>2 ATR) — wait for return to zone.",
                failed=["Price not inside FVG"],
            )
        met.append(f"Unmitigated bullish FVG {zone.bottom:.4f}–{zone.top:.4f}")
        stop = zone.bottom - atr_now * 0.3
        targets, rr = update_result_levels(BUY, price, stop, [2.0, 4.0, 6.0])
        return StrategyResult(
            direction=BUY,
            entry=price,
            stop_loss=round(stop, 8),
            targets=targets,
            risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation="ICT model long: HTF bullish bias, sell-side liquidity swept, "
            "displacement up through structure leaving a bullish FVG for entry.",
            invalidation=f"Displacement below {stop:.4f} invalidates the model.",
            conditions_met=met,
            conditions_failed=failed,
            setup_exists=True,
        )

    if not sweep_bull and not disp_bull and bias in ("bearish", "neutral"):
        entry = (zone.top + zone.bottom) / 2
        if abs(price - entry) > atr_now * 2:
            return StrategyResult.no_trade(
                f"Short setup valid but price is {abs(price - entry):.4f} from the FVG.",
                failed=["Price not inside FVG"],
            )
        met.append(f"Unmitigated bearish FVG {zone.top:.4f}–{zone.bottom:.4f}")
        stop = zone.top + atr_now * 0.3
        targets, rr = update_result_levels(SELL, price, stop, [2.0, 4.0, 6.0])
        return StrategyResult(
            direction=SELL,
            entry=price,
            stop_loss=round(stop, 8),
            targets=targets,
            risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation="ICT model short: HTF bearish bias, buy-side liquidity swept, "
            "displacement down leaving a bearish FVG for entry.",
            invalidation=f"Displacement above {stop:.4f} invalidates the model.",
            conditions_met=met,
            conditions_failed=failed,
            setup_exists=True,
        )

    failed.append(f"Displacement direction conflicts with bias {bias}")
    return StrategyResult.no_trade("Sweep/displacement direction does not match bias.", failed=failed)


# ------------------------------------------------------------------ 2. FVG
def run_fvg(ctx: StrategyContext) -> StrategyResult:
    err = _need(ctx, 50)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr_now(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    fvgs = [g for g in find_fvgs(candles) if not g.mitigated]
    if not fvgs:
        return StrategyResult.no_trade("No unmitigated FVGs on this chart.", failed=["FVG list empty"])
    zone = fvgs[-1]
    age = len(candles) - zone.index
    if age > 30:
        return StrategyResult.no_trade(
            f"Newest FVG is {age} bars old — stale for entry.",
            failed=["FVG too old"],
        )
    met = [f"{zone.kind} FVG {zone.bottom:.4f}–{zone.top:.4f} ({age} bars old)"]
    failed: list[str] = []
    trend = analyze_structure(candles, 2).trend
    met.append(f"Structure trend: {trend}")

    if zone.kind == "bullish" and trend != "bearish":
        if zone.bottom <= price <= zone.top + atr_now * 0.5:
            met.append("Price inside bullish FVG")
            stop = zone.bottom - atr_now * 0.3
            targets, rr = update_result_levels(BUY, price, stop, [1.5, 3.0, 5.0])
            return StrategyResult(
                direction=BUY, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Long while price trades inside an unmitigated bullish FVG in a non-bearish structure.",
                invalidation=f"Acceptance below {stop:.4f} closes the gap.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("Price not in bullish FVG")
    elif zone.kind == "bearish" and trend != "bullish":
        if zone.top >= price >= zone.bottom - atr_now * 0.5:
            met.append("Price inside bearish FVG")
            stop = zone.top + atr_now * 0.3
            targets, rr = update_result_levels(SELL, price, stop, [1.5, 3.0, 5.0])
            return StrategyResult(
                direction=SELL, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Short while price trades inside an unmitigated bearish FVG in a non-bullish structure.",
                invalidation=f"Acceptance above {stop:.4f} closes the gap.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("Price not in bearish FVG")
    else:
        failed.append("FVG kind conflicts with structure trend")
    return StrategyResult.no_trade("No actionable FVG entry.", failed=failed)


# ----------------------------------------------------------- 3. Order Blocks
def run_order_blocks(ctx: StrategyContext) -> StrategyResult:
    err = _need(ctx, 60)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr_now(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    obs = [ob for ob in find_order_blocks(candles) if not ob.mitigated]
    if not obs:
        return StrategyResult.no_trade("No fresh (unmitigated) order blocks.", failed=["OB list empty"])
    ob = obs[-1]
    age = len(candles) - ob.index
    met = [f"{ob.kind} order block {ob.low:.4f}–{ob.high:.4f} ({age} bars old, fresh)"]
    failed: list[str] = []
    structure = analyze_structure(candles, 2)
    met.append(f"Structure: {structure.trend}")

    if ob.kind == "bullish" and structure.trend != "bearish":
        if ob.low - atr_now * 0.2 <= price <= ob.high + atr_now * 0.4:
            met.append("Price revisiting bullish OB zone")
            last = candles[-1]
            if last.close > last.open:
                met.append("Bullish reaction candle inside OB")
                stop = ob.low - atr_now * 0.3
                targets, rr = update_result_levels(BUY, price, stop, [2.0, 4.0, 6.0])
                return StrategyResult(
                    direction=BUY, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Long from a fresh bullish order block with bullish reaction.",
                    invalidation=f"Close below {stop:.4f} means the OB failed.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("No bullish reaction inside OB")
        else:
            failed.append("Price not at the OB")
    elif ob.kind == "bearish" and structure.trend != "bullish":
        if ob.high + atr_now * 0.2 >= price >= ob.low - atr_now * 0.4:
            met.append("Price revisiting bearish OB zone")
            last = candles[-1]
            if last.close < last.open:
                met.append("Bearish reaction candle inside OB")
                stop = ob.high + atr_now * 0.3
                targets, rr = update_result_levels(SELL, price, stop, [2.0, 4.0, 6.0])
                return StrategyResult(
                    direction=SELL, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Short from a fresh bearish order block with bearish reaction.",
                    invalidation=f"Close above {stop:.4f} means the OB failed.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("No bearish reaction inside OB")
        else:
            failed.append("Price not at the OB")
    else:
        failed.append("OB side conflicts with structure")
    return StrategyResult.no_trade("No tradeable order-block reaction.", failed=failed)


# -------------------------------------------------------- 4. Breaker Blocks
def run_breaker(ctx: StrategyContext) -> StrategyResult:
    """A failed order block that price closes through becomes a breaker;
    the retest of that breaker is the entry."""
    err = _need(ctx, 80)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr_now(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")

    obs = find_order_blocks(candles)
    breaker = None
    for ob in reversed(obs[-12:]):
        if not ob.mitigated:
            continue
        # breaker: price closed decisively through the OB (>= 0.8 ATR beyond)
        for j in range(ob.index + 3, len(candles)):
            c = candles[j]
            if ob.kind == "bullish" and c.close < ob.low - 0.8 * atr_now:
                breaker = ("bearish", ob.high, ob.low, j)  # failed bullish OB → resistance
                break
            if ob.kind == "bearish" and c.close > ob.high + 0.8 * atr_now:
                breaker = ("bullish", ob.high, ob.low, j)  # failed bearish OB → support
                break
        if breaker:
            break
    if breaker is None:
        return StrategyResult.no_trade(
            "No breaker block formed (no order block decisively violated recently).",
            failed=["Breaker pattern absent"],
        )
    kind, hi, lo, broken_at = breaker
    age = len(candles) - broken_at
    met = [f"{kind} breaker at {lo:.4f}–{hi:.4f} (violation {age} bars ago)"]
    failed: list[str] = []
    if age > 40:
        return StrategyResult.no_trade("Breaker too old to trade.", failed=["Breaker stale"])

    if kind == "bullish":
        if abs(price - hi) <= atr_now * 1.0 or price > hi:
            met.append("Price retesting breaker support")
            last = candles[-1]
            if last.close > last.open:
                met.append("Bullish rejection at breaker")
                stop = lo - atr_now * 0.3
                targets, rr = update_result_levels(BUY, price, stop, [2.0, 4.0])
                return StrategyResult(
                    direction=BUY, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Long on retest of a bullish breaker (failed bearish OB now acting as support).",
                    invalidation=f"Close below {stop:.4f} invalidates the breaker.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("No bullish rejection candle")
        else:
            failed.append("Price not at breaker level")
    else:
        if abs(price - lo) <= atr_now * 1.0 or price < lo:
            met.append("Price retesting breaker resistance")
            last = candles[-1]
            if last.close < last.open:
                met.append("Bearish rejection at breaker")
                stop = hi + atr_now * 0.3
                targets, rr = update_result_levels(SELL, price, stop, [2.0, 4.0])
                return StrategyResult(
                    direction=SELL, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Short on retest of a bearish breaker (failed bullish OB now acting as resistance).",
                    invalidation=f"Close above {stop:.4f} invalidates the breaker.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("No bearish rejection candle")
        # note: elif chain end
    if kind == "bullish" and not failed:
        pass
    elif kind == "bearish" and not failed:
        pass
    return StrategyResult.no_trade("Breaker not at a tradeable location.", failed=failed)


# ------------------------------------------------------ 5. Liquidity Sweeps
def run_liquidity_sweeps(ctx: StrategyContext) -> StrategyResult:
    err = _need(ctx, 60)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr_now(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    sweeps = [s for s in liquidity_sweeps(candles, 20) if len(candles) - s["index"] <= 5]
    if not sweeps:
        return StrategyResult.no_trade(
            "No liquidity sweep in the last 5 bars.",
            failed=["Sweep missing"],
        )
    s = sweeps[-1]
    c = candles[s["index"]]
    met = [f"Sweep of {s['kind']} liquidity at {s['level']:.4f} ({len(candles) - s['index']} bars ago)"]
    failed: list[str] = []
    # displacement close back inside = confirmation
    if s["kind"] == "sell-side":  # lows taken → long
        met.append("Lows swept then closed back above (stop hunt complete)")
        last = candles[-1]
        if last.close > last.open:
            met.append("Bullish follow-through candle")
            stop = min(c.low for c in candles[-2:]) - atr_now * 0.3
            targets, rr = update_result_levels(BUY, price, stop, [1.5, 3.0, 5.0])
            return StrategyResult(
                direction=BUY, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Long after sell-side liquidity was grabbed and price reclaimed the level.",
                invalidation=f"Close below {stop:.4f} re-opens the swept lows.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("No bullish follow-through")
    else:  # highs taken → short
        met.append("Highs swept then closed back below (stop hunt complete)")
        last = candles[-1]
        if last.close < last.open:
            met.append("Bearish follow-through candle")
            stop = max(c.high for c in candles[-2:]) + atr_now * 0.3
            targets, rr = update_result_levels(SELL, price, stop, [1.5, 3.0, 5.0])
            return StrategyResult(
                direction=SELL, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Short after buy-side liquidity was grabbed and price lost the level.",
                invalidation=f"Close above {stop:.4f} re-opens the swept highs.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("No bearish follow-through")
    return StrategyResult.no_trade("Sweep without follow-through.", failed=failed)


# ------------------------------------------------------------------ 6. BOS
def run_bos(ctx: StrategyContext) -> StrategyResult:
    err = _need(ctx, 50)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr_now(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    state = analyze_structure(candles, 2)
    ev = state.last_event
    if ev is None or ev.kind != "BOS":
        return StrategyResult.no_trade(
            "No break of structure event on this chart.",
            failed=["BOS absent"],
        )
    age = len(candles) - ev.index
    if age > 8:
        return StrategyResult.no_trade(
            f"Last BOS is {age} bars old — too stale to enter.",
            failed=["BOS stale"],
        )
    met = [f"BOS {ev.direction} at {ev.level:.4f} ({age} bars ago)"]
    failed: list[str] = []
    # continuation entry: retest of broken swing
    if ev.direction == "bullish":
        if price >= ev.level - atr_now * 0.5:
            met.append("Price holding above broken swing high")
            last = candles[-1]
            if last.close > last.open:
                met.append("Bullish continuation candle")
                stop = ev.level - atr_now * 0.6
                targets, rr = update_result_levels(BUY, price, stop, [1.5, 2.5, 4.0])
                return StrategyResult(
                    direction=BUY, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Long continuation after bullish BOS with retest holding.",
                    invalidation=f"Close below {stop:.4f} reclaims the broken level.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("No bullish continuation candle")
        else:
            failed.append("Price back below broken level")
    else:
        if price <= ev.level + atr_now * 0.5:
            met.append("Price held below broken swing low")
            last = candles[-1]
            if last.close < last.open:
                met.append("Bearish continuation candle")
                stop = ev.level + atr_now * 0.6
                targets, rr = update_result_levels(SELL, price, stop, [1.5, 2.5, 4.0])
                return StrategyResult(
                    direction=SELL, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Short continuation after bearish BOS with retest holding.",
                    invalidation=f"Close above {stop:.4f} reclaims the broken level.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("No bearish continuation candle")
        else:
            failed.append("Price back above broken level")
    return StrategyResult.no_trade("BOS without continuation entry.", failed=failed)


# ---------------------------------------------------------------- 7. CHOCH
def run_choch(ctx: StrategyContext) -> StrategyResult:
    err = _need(ctx, 50)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr_now(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    state = analyze_structure(candles, 2)
    ev = state.last_event
    if ev is None or ev.kind != "CHOCH":
        return StrategyResult.no_trade(
            "No change of character — trend still in the same delivery.",
            failed=["CHOCH absent"],
        )
    age = len(candles) - ev.index
    if age > 5:
        return StrategyResult.no_trade(
            f"CHOCH is {age} bars old — too stale.",
            failed=["CHOCH stale"],
        )
    met = [f"CHOCH {ev.direction} at {ev.level:.4f} ({age} bars ago)"]
    failed: list[str] = []
    if ev.direction == "bullish":
        met.append("Trend shifted from bearish to bullish")
        if price >= ev.level - atr_now * 0.5:
            met.append("Price above CHOCH level after retest")
            stop = ev.level - atr_now * 0.6
            targets, rr = update_result_levels(BUY, price, stop, [2.0, 3.5, 5.0])
            return StrategyResult(
                direction=BUY, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Long on new bullish delivery after a change of character.",
                invalidation=f"Close below {stop:.4f} returns to the old trend.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("Price below CHOCH level")
    else:
        met.append("Trend shifted from bullish to bearish")
        if price <= ev.level + atr_now * 0.5:
            met.append("Price below CHOCH level after retest")
            stop = ev.level + atr_now * 0.6
            targets, rr = update_result_levels(SELL, price, stop, [2.0, 3.5, 5.0])
            return StrategyResult(
                direction=SELL, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Short on new bearish delivery after a change of character.",
                invalidation=f"Close above {stop:.4f} returns to the old trend.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("Price above CHOCH level")
    return StrategyResult.no_trade("CHOCH not tradeable at current price.", failed=failed)


# --------------------------------------------------------- 8. Displacement
def run_displacement(ctx: StrategyContext) -> StrategyResult:
    """Enter in the direction of the latest high-momentum displacement leg
    when it breaks structure and leaves value behind."""
    err = _need(ctx, 60)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr_now(candles)
    if atr_now is None or atr_now <= 0:
        return StrategyResult.no_trade("ATR unavailable.")
    e20 = ema(candles, 20)
    if e20[-1] is None:
        return StrategyResult.no_trade("EMA not warmed up.")

    # find strongest displacement in last 15 bars
    best = None
    for i in range(max(1, len(candles) - 15), len(candles)):
        c = candles[i]
        body = abs(c.close - c.open)
        if best is None or body > best[1]:
            best = (i, body, c.close > c.open)
    if best is None or best[1] < 1.5 * atr_now:
        return StrategyResult.no_trade(
            "No displacement candle (>1.5 ATR body) in the last 15 bars.",
            failed=["Displacement missing"],
        )
    idx, body, bull = best
    met = [f"Displacement {'up' if bull else 'down'} at bar {idx} (body {body:.4f} = {body/atr_now:.1f}× ATR)"]
    failed: list[str] = []
    structure = analyze_structure(candles, 2)
    met.append(f"Structure: {structure.trend}")

    # continuation: price didn't retrace more than 50% of the displacement leg
    leg = candles[idx]
    retraced = (
        (price - leg.open) / (leg.close - leg.open) if leg.close != leg.open else 1
    )
    if bull and retraced < 0.62 and price > e20[-1]:
        met.append(f"Retrace only {retraced*100:.0f}% of displacement leg")
        met.append("Price above EMA20")
        stop = leg.low - atr_now * 0.3
        targets, rr = update_result_levels(BUY, price, stop, [1.5, 3.0, 5.0])
        return StrategyResult(
            direction=BUY, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation="Long continuation after strong bullish displacement with shallow retrace.",
            invalidation=f"Close below {stop:.4f} erases the displacement leg.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )
    if not bull and retraced > 0.38 and price < e20[-1]:
        met.append(f"Retrace only {(1-retraced)*100:.0f}% of displacement leg")
        met.append("Price below EMA20")
        stop = leg.high + atr_now * 0.3
        targets, rr = update_result_levels(SELL, price, stop, [1.5, 3.0, 5.0])
        return StrategyResult(
            direction=SELL, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation="Short continuation after strong bearish displacement with shallow retrace.",
            invalidation=f"Close above {stop:.4f} erases the displacement leg.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )
    failed.append("Retrace too deep or momentum/EMA filter failed")
    return StrategyResult.no_trade("Displacement already fully retraced.", failed=failed)


# -------------------------------------------------- 9. Premium/Discount
def run_premium_discount(ctx: StrategyContext) -> StrategyResult:
    err = _need(ctx, 50)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    atr_now = _atr_now(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    zones = premium_discount_zones(candles, lookback=min(120, len(candles)))
    met = [
        f"Range {zones['low']:.4f}–{zones['high']:.4f}, EQ {zones['equilibrium']:.4f}",
        f"Price in {zones['zone']}",
    ]
    failed: list[str] = []
    trend = analyze_structure(candles, 2).trend
    met.append(f"Structure: {trend}")

    # ICT rule: buy in discount when bullish, sell in premium when bearish
    if zones["zone"] == "discount" and trend == "bullish":
        # confirmation: price reacting at discount + bullish candle
        last = candles[-1]
        if last.close > last.open and price < zones["equilibrium"]:
            met.append("Bullish candle in discount zone")
            stop = zones["low"] - atr_now * 0.3
            targets, rr = update_result_levels(BUY, price, stop, [1.5, 3.0])
            targets = [zones["equilibrium"], zones["high"]]
            from .base import risk_reward
            rr = risk_reward(BUY, price, stop, targets[0])
            return StrategyResult(
                direction=BUY, entry=price, stop_loss=round(stop, 8),
                targets=[round(t, 8) for t in targets], risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Long in discount while structure is bullish — target EQ then range high.",
                invalidation=f"Close below {stop:.4f} invalidates the range low.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("No bullish confirmation in discount")
    elif zones["zone"] == "premium" and trend == "bearish":
        last = candles[-1]
        if last.close < last.open and price > zones["equilibrium"]:
            met.append("Bearish candle in premium zone")
            stop = zones["high"] + atr_now * 0.3
            targets = [zones["equilibrium"], zones["low"]]
            from .base import risk_reward
            rr = risk_reward(SELL, price, stop, targets[0])
            return StrategyResult(
                direction=SELL, entry=price, stop_loss=round(stop, 8),
                targets=[round(t, 8) for t in targets], risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Short in premium while structure is bearish — target EQ then range low.",
                invalidation=f"Close above {stop:.4f} invalidates the range high.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("No bearish confirmation in premium")
    else:
        failed.append(f"{zones['zone'].capitalize()} price with {trend} structure is not the ICT pairing")
    return StrategyResult.no_trade("Premium/discount location not aligned with structure.", failed=failed)


register(StrategySpec("ict", "ICT / SMC", "Smart Money Concepts",
    "Full model: HTF bias, liquidity sweep, displacement, FVG entry.",
    ["5m", "15m", "1h", "4h"], run_ict_smc, {}))
register(StrategySpec("fvg", "Fair Value Gap (FVG)", "Smart Money Concepts",
    "Enter price inside an unmitigated fair value gap with structure alignment.",
    ["5m", "15m", "1h", "4h"], run_fvg, {}))
register(StrategySpec("ob", "Order Blocks", "Smart Money Concepts",
    "Trade reactions at fresh unmitigated order blocks.",
    ["15m", "1h", "4h"], run_order_blocks, {}))
register(StrategySpec("breaker", "Breaker Blocks", "Smart Money Concepts",
    "Retest of a violated order block acting as the opposite side of the range.",
    ["15m", "1h", "4h"], run_breaker, {}))
register(StrategySpec("sweep", "Liquidity Sweeps", "Smart Money Concepts",
    "Fade stop hunts: enter after a swing extreme is swept and reclaimed.",
    ["5m", "15m", "1h"], run_liquidity_sweeps, {}))
register(StrategySpec("bos", "BOS (Break of Structure)", "Smart Money Concepts",
    "Continuation entries after a confirmed break of structure.",
    ["15m", "1h", "4h"], run_bos, {}))
register(StrategySpec("choch", "CHOCH (Change of Character)", "Smart Money Concepts",
    "Enter on trend-change confirmation at the character-flip level.",
    ["15m", "1h", "4h"], run_choch, {}))
register(StrategySpec("displacement", "Displacement", "Smart Money Concepts",
    "Follow strong impulse legs that hold their retrace.",
    ["5m", "15m", "1h"], run_displacement, {}))
register(StrategySpec("premdisc", "Premium and Discount Zones", "Smart Money Concepts",
    "Buy discount in bullish ranges, sell premium in bearish ranges.",
    ["15m", "1h", "4h", "1D"], run_premium_discount, {}))
