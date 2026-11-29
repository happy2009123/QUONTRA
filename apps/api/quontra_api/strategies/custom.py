"""Custom Strategy: user configures indicators, conditions, stops, targets.

Params schema (StrategyContext.params):
  indicators: [{"name": "rsi", "period": 14}, {"name": "ema", "period": 20}]
  entry_long_conditions:  [{"indicator": "rsi", "op": "<", "value": 30},
                           {"indicator": "price_vs_ema", "period": 20, "op": ">", ...}]
  entry_short_conditions: [...]
  stop_rule: "atr" | "swing" | "percent"
  stop_atr_mult / stop_percent / swing_lookback
  target_rr: [1.5, 2.5, 4.0]
  min_rr: 1.5
Supported indicator names: rsi, ema, sma, macd_hist, atr, bb_upper, bb_lower, supertrend_dir, atr_normalized, price
Operators: > < >= <= cross_above cross_below
"""

from __future__ import annotations

from typing import Any

from ..indicators import (
    atr as atr_ind,
    bollinger,
    ema,
    macd,
    rsi,
    sma,
    supertrend,
)
from ..structure import find_swings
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

SUPPORTED_INDICATORS = {
    "rsi",
    "ema",
    "sma",
    "macd_hist",
    "atr",
    "bb_upper",
    "bb_lower",
    "bb_mid",
    "supertrend_dir",
    "price",
    "atr_normalized",
}


def _indicator_series(ctx: StrategyContext, spec: dict[str, Any]) -> list:
    name = str(spec.get("name", "")).lower()
    period = int(spec.get("period", 14))
    candles = ctx.candles
    if name == "rsi":
        return rsi(candles, period)
    if name == "ema":
        return ema(candles, period)
    if name == "sma":
        return sma(candles, period)
    if name == "macd_hist":
        _, _, hist = macd(
            candles, int(spec.get("fast", 12)), int(spec.get("slow", 26)), period
        )
        return hist
    if name == "atr":
        return atr_ind(candles, period)
    if name in ("bb_upper", "bb_lower", "bb_mid"):
        u, m, l = bollinger(candles, period, float(spec.get("std_mult", 2.0)))
        return {"bb_upper": u, "bb_lower": l, "bb_mid": m}[name]
    if name == "supertrend_dir":
        _, direction = supertrend(candles, period, float(spec.get("multiplier", 3.0)))
        return [float(d) if d is not None else None for d in direction]
    if name == "price":
        return [c.close for c in candles]
    if name == "atr_normalized":
        a = atr_ind(candles, period)
        return [
            (c.close - c.low) / av if av else None
            for c, av in zip(candles, a)
        ]
    raise ValueError(f"Unsupported indicator: {name}")


def _last_valid(series: list, offset: int = 0) -> float | None:
    idx = len(series) - 1 - offset
    while idx >= 0:
        v = series[idx]
        if v is not None:
            return float(v)
        idx -= 1
    return None


def _cross(series_a: list, series_b: list | float, direction: str, offset: int = 0) -> bool:
    i = len(series_a) - 1 - offset
    if i < 1:
        return False
    a_now, a_prev = series_a[i], series_a[i - 1]
    b_now = series_b[i] if isinstance(series_b, list) else series_b
    b_prev = series_b[i - 1] if isinstance(series_b, list) else series_b
    if None in (a_now, a_prev, b_now, b_prev):
        return False
    if direction == "cross_above":
        return a_prev <= b_prev and a_now > b_now
    return a_prev >= b_prev and a_now < b_now


def _check_condition(
    ctx: StrategyContext,
    cond: dict[str, Any],
    cache: dict[str, list],
    side: str,
) -> tuple[bool, str]:
    """Evaluate a single user condition. Returns (satisfied, description)."""
    name = str(cond.get("indicator", "")).lower()
    op = str(cond.get("op", ">")).lower()
    value = cond.get("value")
    spec = {"name": name, "period": int(cond.get("period", 14))}
    if name == "price_vs_ema" or name == "price_vs_sma":
        base = name.split("_vs_")[1]
        key = f"{base}_{cond.get('period', 20)}"
        if key not in cache:
            cache[key] = _indicator_series(ctx, {"name": base, "period": int(cond.get("period", 20))})
        ind = cache[key]
        last_ind = _last_valid(ind)
        price = ctx.price
        if last_ind is None:
            return False, f"{name}({cond.get('period')}) not warmed up"
        rel = price - last_ind
        if op in (">", "cross_above"):
            ok = rel > 0
        else:
            ok = rel < 0
        return ok, f"price {'>' if rel > 0 else '<'} {base}{cond.get('period', 20)} ({last_ind:.5f})"

    if name not in SUPPORTED_INDICATORS:
        return False, f"unsupported indicator '{name}'"
    if name not in cache:
        cache[name] = _indicator_series(ctx, spec)
    series = cache[name]
    now = _last_valid(series, 0)
    prev = _last_valid(series, 1)
    if now is None:
        return False, f"{name} not warmed up"

    if op in ("cross_above", "cross_below"):
        if value is None:
            # cross against another indicator series required via "against"
            against = cond.get("against", "value")
            return False, f"cross condition needs explicit value (got {against})"
        if _cross(series, float(value), op):
            return True, f"{name} crossed {op.replace('_', ' ')} {value}"
        return False, f"{name} has not crossed {value}"

    target = float(value) if value is not None else 0.0
    if op == ">":
        ok = now > target
    elif op == "<":
        ok = now < target
    elif op == ">=":
        ok = now >= target
    else:
        ok = now <= target
    return ok, f"{name} {op} {target} (actual {now:.5f})"


def run_custom(ctx: StrategyContext) -> StrategyResult:
    p = ctx.params
    entry_long = p.get("entry_long_conditions") or []
    entry_short = p.get("entry_short_conditions") or []
    if not entry_long and not entry_short:
        return StrategyResult.no_trade(
            "Custom strategy has no entry conditions configured.",
            failed=["entry_long_conditions / entry_short_conditions empty"],
        )
    if len(ctx.candles) < 60:
        return StrategyResult.no_trade("Insufficient candles (<60) for indicator warm-up.")

    cache: dict[str, list] = {}
    met: list[str] = []
    failed: list[str] = []
    price = ctx.price
    atr_now = _last_valid(atr_ind(ctx.candles, 14))
    if atr_now is None:
        return StrategyResult.no_trade("ATR unavailable for stop calculation.")

    def evaluate(conds: list[dict[str, Any]], label: str) -> tuple[bool, list[str], list[str]]:
        m, f = [], []
        for cond in conds:
            ok, desc = _check_condition(ctx, cond, cache, label)
            (m if ok else f).append(desc)
        return (not f and bool(m)), m, f

    best: tuple[str, bool, list[str], list[str]] | None = None
    if entry_long:
        ok, m, f = evaluate(entry_long, "long")
        best = ("long", ok, m, f)
        if not ok:
            failed.extend([f"[long] {x}" for x in f])
        met.extend([f"[long] {x}" for x in m])
    if entry_short:
        ok, m, f = evaluate(entry_short, "short")
        if not best or (not best[1] and ok):
            best = ("short", ok, m, f)
        if not ok:
            failed.extend([f"[short] {x}" for x in f])
        if ok:
            met.extend([f"[short] {x}" for x in m])

    if best is None or not best[1]:
        # HOLD check: if a position exists, and its side's conditions still hold
        return StrategyResult.no_trade(
            "Custom entry conditions not satisfied.",
            failed=failed or ["no conditions met"],
        )

    side, _, side_met, _ = best

    # stop rule
    stop_rule = str(p.get("stop_rule", "atr"))
    if stop_rule == "percent":
        pct = float(p.get("stop_percent", 1.0)) / 100.0
        stop = price * (1 - pct) if side == "long" else price * (1 + pct)
    elif stop_rule == "swing":
        lookback = int(p.get("swing_lookback", 3))
        window = ctx.candles[-lookback:]
        stop = (min(c.low for c in window) if side == "long" else max(c.high for c in window))
        stop = stop - 0.1 * atr_now if side == "long" else stop + 0.1 * atr_now
    else:  # atr
        mult = float(p.get("stop_atr_mult", 1.5))
        stop = price - mult * atr_now if side == "long" else price + mult * atr_now

    rr_levels = p.get("target_rr") or [2.0, 3.0, 4.0]
    rr_levels = [float(x) for x in rr_levels]
    direction = BUY if side == "long" else SELL
    targets, rr = update_result_levels(direction, price, stop, rr_levels)

    min_rr = float(p.get("min_rr", 1.0))
    if rr is None or rr < min_rr:
        return StrategyResult.no_trade(
            f"Entry conditions met but R:R {rr} below required minimum {min_rr}.",
            failed=failed + [f"R:R {rr} < min_rr {min_rr}"],
        )

    # HOLD: if existing position matches the satisfied side and direction sign
    if ctx.existing_position and ctx.existing_position == side:
        return StrategyResult(
            direction="HOLD",
            setup_exists=True,
            confidence=score_confidence(side_met, failed),
            explanation="Custom strategy conditions still hold for the open "
            f"{ctx.existing_position} position.",
            invalidation=f"Close the position if price violates {stop:.4f}.",
            conditions_met=side_met,
            conditions_failed=failed,
        )

    return StrategyResult(
        direction=direction,
        entry=price,
        stop_loss=round(stop, 8),
        targets=targets,
        risk_reward=rr,
        confidence=score_confidence(side_met, failed),
        explanation="Custom strategy: all configured "
        f"{side} entry conditions satisfied with R:R {rr} ≥ {min_rr}.",
        invalidation=f"Stop at {stop:.4f} ({stop_rule} rule); any failed condition below "
        "also voids the setup.",
        conditions_met=side_met,
        conditions_failed=failed,
        setup_exists=True,
    )


register(StrategySpec(
    key="custom",
    name="Custom Strategy",
    category="Custom Strategy",
    description="User-configured indicators, conditions, stop rules, targets and R:R floor.",
    timeframes=["5m", "15m", "30m", "1h", "4h", "1D"],
    run=run_custom,
    default_params={
        "indicators": [{"name": "rsi", "period": 14}],
        "entry_long_conditions": [{"indicator": "rsi", "op": "<", "value": 30}],
        "entry_short_conditions": [{"indicator": "rsi", "op": ">", "value": 70}],
        "stop_rule": "atr",
        "stop_atr_mult": 1.5,
        "target_rr": [1.5, 2.5, 4.0],
        "min_rr": 1.5,
    },
))
