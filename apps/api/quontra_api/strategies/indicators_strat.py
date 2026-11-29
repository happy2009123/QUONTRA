"""Indicator-based strategies: RSI, MACD, VWAP, EMA, SMA, Bollinger, ATR, Supertrend."""

from __future__ import annotations

from ..indicators import (
    atr as atr_ind,
    bollinger,
    ema,
    macd,
    rsi,
    sma,
    supertrend,
    vwap,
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


def _guard(ctx: StrategyContext, n: int) -> StrategyResult | None:
    if len(ctx.candles) < n:
        return StrategyResult.no_trade(f"Insufficient candles (<{n}).")
    return None


def _atr(candles) -> float | None:
    return next((a for a in reversed(atr_ind(candles, 14)) if a is not None), None)


# -------------------------------------------------------------------- RSI
def run_rsi(ctx: StrategyContext) -> StrategyResult:
    err = _guard(ctx, 40)
    if err:
        return err
    candles = ctx.candles
    period = int(ctx.params.get("rsi_period", 14))
    ob = float(ctx.params.get("overbought", 70))
    os_ = float(ctx.params.get("oversold", 30))
    price = ctx.price
    series = rsi(candles, period)
    if series[-1] is None:
        return StrategyResult.no_trade("RSI not warmed up.")
    atr_now = _atr(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    r_now = series[-1]
    r_prev = next((v for v in reversed(series[:-1]) if v is not None), None)
    met: list[str] = []
    failed: list[str] = []

    # Cross back into the tradable band (not just sitting there)
    if r_prev is not None:
        if r_prev < os_ and r_now >= os_:
            met.append(f"RSI crossed up out of oversold ({r_prev:.1f} → {r_now:.1f})")
            if candles[-1].close > candles[-1].open:
                met.append("Bullish reversal candle on cross")
                stop = min(c.low for c in candles[-3:]) - atr_now * 0.3
                targets, rr = update_result_levels(BUY, price, stop, [1.5, 2.5, 4.0])
                return StrategyResult(
                    direction=BUY, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation=f"RSI({period}) exited oversold ({os_:.0f}) upward at {r_now:.1f} with bullish candle.",
                    invalidation=f"Close below {stop:.4f} continues the decline.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("Cross candle not bullish")
        if r_prev > ob and r_now <= ob:
            met.append(f"RSI crossed down out of overbought ({r_prev:.1f} → {r_now:.1f})")
            if candles[-1].close < candles[-1].open:
                met.append("Bearish reversal candle on cross")
                stop = max(c.high for c in candles[-3:]) + atr_now * 0.3
                targets, rr = update_result_levels(SELL, price, stop, [1.5, 2.5, 4.0])
                return StrategyResult(
                    direction=SELL, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation=f"RSI({period}) exited overbought ({ob:.0f}) downward at {r_now:.1f} with bearish candle.",
                    invalidation=f"Close above {stop:.4f} resumes the rally.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("Cross candle not bearish")
        # trend mode: RSI held above 50 in bull regime (when params say trend)
        if str(ctx.params.get("mode", "reversal")) == "trend":
            if r_now > 55 and r_prev is not None and r_prev > 55:
                met.append(f"RSI held above 55 ({r_now:.1f}) — bullish regime")
                stop = price - atr_now * 1.2
                targets, rr = update_result_levels(BUY, price, stop, [2.0, 3.0])
                return StrategyResult(
                    direction=BUY, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation=f"RSI trend mode: regime above 55, momentum long with ATR stop.",
                    invalidation=f"Close below {stop:.4f} or RSI < 45.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
    if not met:
        failed.append(f"RSI {r_now:.1f} not crossing a {os_:.0f}/{ob:.0f} threshold")
    return StrategyResult.no_trade("RSI thresholds not crossed.", failed=failed)


# ------------------------------------------------------------------- MACD
def run_macd(ctx: StrategyContext) -> StrategyResult:
    err = _guard(ctx, 60)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    fast = int(ctx.params.get("fast", 12))
    slow = int(ctx.params.get("slow", 26))
    sig = int(ctx.params.get("signal", 9))
    line, sig_line, hist = macd(candles, fast, slow, sig)
    if hist[-1] is None or hist[-2] is None or hist[-3] is None:
        return StrategyResult.no_trade("MACD not warmed up.")
    atr_now = _atr(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    met: list[str] = []
    failed: list[str] = []

    crossed_up = hist[-2] <= 0 and hist[-1] > 0
    crossed_down = hist[-2] >= 0 and hist[-1] < 0
    expanding_up = hist[-1] > hist[-2] > hist[-3]
    expanding_down = hist[-1] < hist[-2] < hist[-3]

    if crossed_up or (expanding_up and hist[-1] > 0):
        met.append(f"MACD histogram {'crossed above zero' if crossed_up else 'expanding above zero'}")
        if (line[-1] or 0) > (sig_line[-1] or 0):
            met.append("MACD line above signal line")
        stop = min(c.low for c in candles[-3:]) - atr_now * 0.3
        targets, rr = update_result_levels(BUY, price, stop, [1.5, 2.5, 4.0])
        return StrategyResult(
            direction=BUY, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation=f"MACD({fast},{slow},{sig}) turning positive with expanding histogram.",
            invalidation=f"Close below {stop:.4f} or histogram folding back under zero.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )
    if crossed_down or (expanding_down and hist[-1] < 0):
        met.append(f"MACD histogram {'crossed below zero' if crossed_down else 'expanding below zero'}")
        if (line[-1] or 0) < (sig_line[-1] or 0):
            met.append("MACD line below signal line")
        stop = max(c.high for c in candles[-3:]) + atr_now * 0.3
        targets, rr = update_result_levels(SELL, price, stop, [1.5, 2.5, 4.0])
        return StrategyResult(
            direction=SELL, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation=f"MACD({fast},{slow},{sig}) turning negative with expanding histogram.",
            invalidation=f"Close above {stop:.4f} or histogram folding back over zero.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )
    failed.append("No MACD zero/signal cross or histogram expansion")
    return StrategyResult.no_trade("MACD conditions not met.", failed=failed)


# ------------------------------------------------------------------- VWAP
def run_vwap(ctx: StrategyContext) -> StrategyResult:
    err = _guard(ctx, 30)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    series = vwap(candles)
    if series[-1] is None:
        return StrategyResult.no_trade("VWAP unavailable (no volume).")
    atr_now = _atr(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    v = series[-1]
    met: list[str] = []
    failed: list[str] = []
    dist = price - v
    dist_atr = dist / atr_now

    # Mean reversion to VWAP when stretched, continuation on retest
    if str(ctx.params.get("mode", "retest")) == "retest":
        if abs(dist) <= atr_now * 0.3:
            last = candles[-1]
            if price > v and last.close > last.open:
                met.append(f"Price retesting VWAP from above ({v:.4f})")
                met.append("Bullish candle holding VWAP as support")
                stop = v - atr_now * 0.8
                targets, rr = update_result_levels(BUY, price, stop, [1.5, 2.5, 4.0])
                return StrategyResult(
                    direction=BUY, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Long on VWAP retest support (institutional benchmark holding).",
                    invalidation=f"Close below {stop:.4f} loses VWAP.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            if price < v and last.close < last.open:
                met.append(f"Price retesting VWAP from below ({v:.4f})")
                met.append("Bearish candle rejecting VWAP")
                stop = v + atr_now * 0.8
                targets, rr = update_result_levels(SELL, price, stop, [1.5, 2.5, 4.0])
                return StrategyResult(
                    direction=SELL, entry=price, stop_loss=round(stop, 8),
                    targets=targets, risk_reward=rr,
                    confidence=score_confidence(met, failed),
                    explanation="Short on VWAP retest resistance (selling into the benchmark).",
                    invalidation=f"Close above {stop:.4f} reclaims VWAP.",
                    conditions_met=met, conditions_failed=failed, setup_exists=True,
                )
            failed.append("Candle not confirming the retest side")
        else:
            failed.append(f"Price {dist_atr:.2f} ATR from VWAP — not a retest")
    else:  # extension mode: fade extreme deviation
        if dist_atr > 2.0 and candles[-1].close < candles[-1].open:
            met.append(f"Price {dist_atr:.1f} ATR above VWAP (stretched)")
            met.append("Bearish candle starting reversion")
            stop = max(c.high for c in candles[-3:]) + atr_now * 0.2
            targets, rr = update_result_levels(SELL, price, stop, [1.0, 2.0])
            return StrategyResult(
                direction=SELL, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Fade stretched extension above session VWAP toward the mean.",
                invalidation=f"Close above {stop:.4f} keeps stretching.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        if dist_atr < -2.0 and candles[-1].close > candles[-1].open:
            met.append(f"Price {abs(dist_atr):.1f} ATR below VWAP (stretched)")
            met.append("Bullish candle starting reversion")
            stop = min(c.low for c in candles[-3:]) - atr_now * 0.2
            targets, rr = update_result_levels(BUY, price, stop, [1.0, 2.0])
            return StrategyResult(
                direction=BUY, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Fade stretched extension below session VWAP toward the mean.",
                invalidation=f"Close below {stop:.4f} keeps stretching.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("VWAP deviation below extension threshold")
    return StrategyResult.no_trade("VWAP setup not present.", failed=failed)


# -------------------------------------------------------------------- EMA
def run_ema(ctx: StrategyContext) -> StrategyResult:
    err = _guard(ctx, 80)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    p_fast = int(ctx.params.get("fast", 9))
    p_slow = int(ctx.params.get("slow", 21))
    p_trend = int(ctx.params.get("trend", 50))
    f, s, t = ema(candles, p_fast), ema(candles, p_slow), ema(candles, p_trend)
    if f[-1] is None or s[-1] is None or t[-1] is None:
        return StrategyResult.no_trade("EMA windows not warmed up.")
    f_prev, s_prev = f[-2], s[-2]
    if f_prev is None or s_prev is None:
        return StrategyResult.no_trade("EMA comparison not ready.")
    atr_now = _atr(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    met: list[str] = []
    failed: list[str] = []

    crossed_up = f_prev <= s_prev and f[-1] > s[-1]
    crossed_down = f_prev >= s_prev and f[-1] < s[-1]

    if crossed_up and price > t[-1]:
        met.append(f"EMA{p_fast} crossed above EMA{p_slow}")
        met.append(f"Price above EMA{p_trend} (trend filter)")
        stop = min(c.low for c in candles[-3:]) - atr_now * 0.5
        targets, rr = update_result_levels(BUY, price, stop, [2.0, 3.0, 4.5])
        return StrategyResult(
            direction=BUY, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation=f"Bullish EMA cross ({p_fast}/{p_slow}) with price above EMA{p_trend}.",
            invalidation=f"Close below {stop:.4f} or loss of EMA{p_trend}.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )
    if crossed_down and price < t[-1]:
        met.append(f"EMA{p_fast} crossed below EMA{p_slow}")
        met.append(f"Price below EMA{p_trend} (trend filter)")
        stop = max(c.high for c in candles[-3:]) + atr_now * 0.5
        targets, rr = update_result_levels(SELL, price, stop, [2.0, 3.0, 4.5])
        return StrategyResult(
            direction=SELL, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation=f"Bearish EMA cross ({p_fast}/{p_slow}) with price below EMA{p_trend}.",
            invalidation=f"Close above {stop:.4f} or recovery of EMA{p_trend}.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )
    if not crossed_up and not crossed_down:
        # hold state: if aligned and position exists → HOLD
        aligned_long = f[-1] > s[-1] and price > t[-1]
        aligned_short = f[-1] < s[-1] and price < t[-1]
        if ctx.existing_position == "long" and aligned_long:
            return StrategyResult(
                direction="HOLD",
                setup_exists=True,
                confidence=80,
                explanation=f"EMA stack remains bullish ({p_fast}>{p_slow}, price>E{p_trend}) — keep the long open.",
                invalidation=f"Exit if price closes below {t[-1]:.4f} (EMA{p_trend}).",
                conditions_met=[f"EMA{p_fast}>{p_slow}", f"Price > EMA{p_trend}"],
            )
        if ctx.existing_position == "short" and aligned_short:
            return StrategyResult(
                direction="HOLD",
                setup_exists=True,
                confidence=80,
                explanation=f"EMA stack remains bearish ({p_fast}<{p_slow}, price<E{p_trend}) — keep the short open.",
                invalidation=f"Exit if price closes above {t[-1]:.4f} (EMA{p_trend}).",
                conditions_met=[f"EMA{p_fast}<{p_slow}", f"Price < EMA{p_trend}"],
            )
        failed.append("No fresh EMA cross and no position to manage")
    return StrategyResult.no_trade(f"No EMA({p_fast}/{p_slow}) cross signal.", failed=failed)


# -------------------------------------------------------------------- SMA
def run_sma(ctx: StrategyContext) -> StrategyResult:
    err = _guard(ctx, 80)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    p_fast = int(ctx.params.get("fast", 20))
    p_slow = int(ctx.params.get("slow", 50))
    f, s = sma(candles, p_fast), sma(candles, p_slow)
    if f[-1] is None or s[-1] is None or f[-2] is None or s[-2] is None:
        return StrategyResult.no_trade("SMA windows not warmed up.")
    atr_now = _atr(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    met: list[str] = []
    failed: list[str] = []
    crossed_up = f[-2] <= s[-2] and f[-1] > s[-1]
    crossed_down = f[-2] >= s[-2] and f[-1] < s[-1]
    slope = f[-1] - f[-6] if f[-6] is not None else 0

    if crossed_up and slope > 0:
        met.append(f"SMA{p_fast} crossed above SMA{p_slow}")
        met.append("Fast SMA slope rising")
        stop = price - atr_now * 1.5
        targets, rr = update_result_levels(BUY, price, stop, [2.0, 3.0])
        return StrategyResult(
            direction=BUY, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation=f"Golden SMA cross with rising {p_fast}-SMA slope.",
            invalidation=f"Close below {stop:.4f} or SMA{p_fast} rolling back under SMA{p_slow}.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )
    if crossed_down and slope < 0:
        met.append(f"SMA{p_fast} crossed below SMA{p_slow}")
        met.append("Fast SMA slope falling")
        stop = price + atr_now * 1.5
        targets, rr = update_result_levels(SELL, price, stop, [2.0, 3.0])
        return StrategyResult(
            direction=SELL, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation=f"Death SMA cross with falling {p_fast}-SMA slope.",
            invalidation=f"Close above {stop:.4f} or SMA{p_fast} recovering above SMA{p_slow}.",
            conditions_met=met, conditions_failed=failed,
            setup_exists=True,
        )
    failed.append("No SMA cross with confirming slope")
    return StrategyResult.no_trade(f"No SMA({p_fast}/{p_slow}) cross.", failed=failed)


# -------------------------------------------------------- Bollinger Bands
def run_bollinger(ctx: StrategyContext) -> StrategyResult:
    err = _guard(ctx, 40)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    period = int(ctx.params.get("period", 20))
    mult = float(ctx.params.get("std_mult", 2.0))
    upper, mid, lower = bollinger(candles, period, mult)
    if upper[-1] is None or lower[-1] is None or mid[-1] is None:
        return StrategyResult.no_trade("Bollinger not warmed up.")
    atr_now = _atr(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    met: list[str] = []
    failed: list[str] = []
    width = (upper[-1] - lower[-1]) / mid[-1] if mid[-1] else 0
    squeeze = width < 0.02

    # squeeze breakout mode
    if str(ctx.params.get("mode", "breakout")) == "breakout" and squeeze:
        last = candles[-1]
        if last.close > upper[-1]:
            met.append(f"Band squeeze (width {width*100:.1f}%) then close above upper band")
            stop = mid[-1]
            targets, rr = update_result_levels(BUY, price, stop, [2.0, 3.5])
            return StrategyResult(
                direction=BUY, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Volatility squeeze resolved upward — breakout long to next expansion.",
                invalidation=f"Close back inside the bands below {stop:.4f} fails the breakout.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        if last.close < lower[-1]:
            met.append(f"Band squeeze (width {width*100:.1f}%) then close below lower band")
            stop = mid[-1]
            targets, rr = update_result_levels(SELL, price, stop, [2.0, 3.5])
            return StrategyResult(
                direction=SELL, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Volatility squeeze resolved downward — breakout short.",
                invalidation=f"Close back inside the bands above {stop:.4f} fails the breakout.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("No band break after squeeze")

    # mean reversion mode: fade band tags
    if str(ctx.params.get("mode")) == "reversion":
        last = candles[-1]
        if price <= lower[-1] and last.close > last.open:
            met.append(f"Close at/through lower band {lower[-1]:.4f} with bullish candle")
            stop = lower[-1] - atr_now * 0.5
            targets, rr = update_result_levels(BUY, price, stop, [1.0, 2.0])
            return StrategyResult(
                direction=BUY, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Mean-reversion long from the lower band toward the 20-SMA.",
                invalidation=f"Close below {stop:.4f} — band walk continues.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        if price >= upper[-1] and last.close < last.open:
            met.append(f"Close at/through upper band {upper[-1]:.4f} with bearish candle")
            stop = upper[-1] + atr_now * 0.5
            targets, rr = update_result_levels(SELL, price, stop, [1.0, 2.0])
            return StrategyResult(
                direction=SELL, entry=price, stop_loss=round(stop, 8),
                targets=targets, risk_reward=rr,
                confidence=score_confidence(met, failed),
                explanation="Mean-reversion short from the upper band toward the 20-SMA.",
                invalidation=f"Close above {stop:.4f} — band walk continues.",
                conditions_met=met, conditions_failed=failed, setup_exists=True,
            )
        failed.append("Bands not tagged with confirmation")
    if not failed:
        failed.append("Squeeze/break conditions not present")
    return StrategyResult.no_trade("Bollinger conditions not met.", failed=failed)


# -------------------------------------------------------------------- ATR
def run_atr_channel(ctx: StrategyContext) -> StrategyResult:
    """ATR-channel breakout: close beyond price ± N×ATR with follow-through."""
    err = _guard(ctx, 40)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    mult = float(ctx.params.get("atr_mult", 2.0))
    period = int(ctx.params.get("atr_period", 14))
    atrs = atr_ind(candles, period)
    if atrs[-1] is None or atrs[-2] is None:
        return StrategyResult.no_trade("ATR not warmed up.")
    a = atrs[-1]
    upper = candles[-2].close + mult * a
    lower = candles[-2].close - mult * a
    met: list[str] = []
    failed: list[str] = []

    if candles[-1].close > upper and candles[-1].close > candles[-1].open:
        met.append(f"Close {candles[-1].close:.4f} > prior close + {mult}×ATR")
        met.append("Breakout candle is bullish")
        stop = candles[-2].close
        targets, rr = update_result_levels(BUY, price, stop, [1.5, 3.0, 4.5])
        return StrategyResult(
            direction=BUY, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation=f"ATR({period})×{mult} channel breakout to the upside with follow-through.",
            invalidation=f"Re-entry below {stop:.4f} collapses the breakout.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )
    if candles[-1].close < lower and candles[-1].close < candles[-1].open:
        met.append(f"Close {candles[-1].close:.4f} < prior close − {mult}×ATR")
        met.append("Breakout candle is bearish")
        stop = candles[-2].close
        targets, rr = update_result_levels(SELL, price, stop, [1.5, 3.0, 4.5])
        return StrategyResult(
            direction=SELL, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation=f"ATR({period})×{mult} channel breakout to the downside with follow-through.",
            invalidation=f"Re-entry above {stop:.4f} collapses the breakout.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )
    failed.append("Price inside ATR channel")
    return StrategyResult.no_trade("No ATR-channel breakout.", failed=failed)


# -------------------------------------------------------------- Supertrend
def run_supertrend(ctx: StrategyContext) -> StrategyResult:
    err = _guard(ctx, 50)
    if err:
        return err
    candles = ctx.candles
    price = ctx.price
    period = int(ctx.params.get("period", 10))
    mult = float(ctx.params.get("multiplier", 3.0))
    line, direction = supertrend(candles, period, mult)
    if direction[-1] is None or direction[-2] is None:
        return StrategyResult.no_trade("Supertrend not warmed up.")
    atr_now = _atr(candles)
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable.")
    met: list[str] = []
    failed: list[str] = []
    flip_up = direction[-2] == -1 and direction[-1] == 1
    flip_down = direction[-2] == 1 and direction[-1] == -1
    st = line[-1] or price

    if flip_up:
        met.append(f"Supertrend flipped bullish at {st:.4f}")
        met.append("Close above flipped line")
        stop = st - atr_now * 0.2
        targets, rr = update_result_levels(BUY, price, stop, [2.0, 3.5, 5.0])
        return StrategyResult(
            direction=BUY, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation=f"Supertrend({period},{mult}) flipped to bullish — trend-following long.",
            invalidation=f"Supertrend flipping back bearish / close below {stop:.4f}.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )
    if flip_down:
        met.append(f"Supertrend flipped bearish at {st:.4f}")
        met.append("Close below flipped line")
        stop = st + atr_now * 0.2
        targets, rr = update_result_levels(SELL, price, stop, [2.0, 3.5, 5.0])
        return StrategyResult(
            direction=SELL, entry=price, stop_loss=round(stop, 8),
            targets=targets, risk_reward=rr,
            confidence=score_confidence(met, failed),
            explanation=f"Supertrend({period},{mult}) flipped to bearish — trend-following short.",
            invalidation=f"Supertrend flipping back bullish / close above {stop:.4f}.",
            conditions_met=met, conditions_failed=failed, setup_exists=True,
        )

    # manage existing position with the active line
    if ctx.existing_position == "long" and direction[-1] == 1:
        return StrategyResult(
            direction="HOLD", setup_exists=True, confidence=85,
            explanation=f"Supertrend still bullish above {st:.4f} — hold the long.",
            invalidation=f"Exit on close below {st:.4f}.",
            conditions_met=["Supertrend direction = up"],
        )
    if ctx.existing_position == "short" and direction[-1] == -1:
        return StrategyResult(
            direction="HOLD", setup_exists=True, confidence=85,
            explanation=f"Supertrend still bearish below {st:.4f} — hold the short.",
            invalidation=f"Exit on close above {st:.4f}.",
            conditions_met=["Supertrend direction = down"],
        )
    failed.append("No Supertrend flip in the current bars")
    return StrategyResult.no_trade("Supertrend has not flipped recently.", failed=failed)


register(StrategySpec("rsi", "RSI", "Indicator-Based Strategies",
    "Overbought/oversold crosses and regime filtering via Relative Strength Index.",
    ["5m", "15m", "30m", "1h"], run_rsi,
    {"rsi_period": 14, "overbought": 70, "oversold": 30, "mode": "reversal"}))
register(StrategySpec("macd", "MACD", "Indicator-Based Strategies",
    "MACD line/signal crosses and histogram expansion entries.",
    ["15m", "30m", "1h", "4h"], run_macd, {"fast": 12, "slow": 26, "signal": 9}))
register(StrategySpec("vwap", "VWAP", "Indicator-Based Strategies",
    "Session VWAP retest or extension-fade entries for institutional benchmark levels.",
    ["1m", "5m", "15m", "30m"], run_vwap, {"mode": "retest"}))
register(StrategySpec("ema", "EMA", "Indicator-Based Strategies",
    "Fast/slow EMA crosses confirmed by a long-period trend filter.",
    ["15m", "30m", "1h", "4h"], run_ema, {"fast": 9, "slow": 21, "trend": 50}))
register(StrategySpec("sma", "SMA", "Indicator-Based Strategies",
    "Classic golden/death cross with slope confirmation.",
    ["1h", "4h", "1D"], run_sma, {"fast": 20, "slow": 50}))
register(StrategySpec("bb", "Bollinger Bands", "Indicator-Based Strategies",
    "Squeeze breakouts or band-tag mean reversion with confirmation candles.",
    ["15m", "30m", "1h"], run_bollinger, {"period": 20, "std_mult": 2.0, "mode": "breakout"}))
register(StrategySpec("atr", "ATR", "Indicator-Based Strategies",
    "Volatility-channel breakouts measured in ATR units.",
    ["15m", "1h", "4h"], run_atr_channel, {"atr_mult": 2.0, "atr_period": 14}))
register(StrategySpec("supertrend", "Supertrend", "Indicator-Based Strategies",
    "Follow directional Supertrend flips with line-based stops.",
    ["15m", "30m", "1h", "4h"], run_supertrend, {"period": 10, "multiplier": 3.0}))
