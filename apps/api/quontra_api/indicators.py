"""Technical indicator engine. Pure functions over candle lists, no look-ahead bias:
every value at index i uses only data up to and including i (or explicitly windows ending at i).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .marketdata.base import Candle


@dataclass
class IndicatorSeries:
    values: list[float | None]


def _close(candles: list[Candle]) -> np.ndarray:
    return np.array([c.close for c in candles], dtype=float)


def _high(candles: list[Candle]) -> np.ndarray:
    return np.array([c.high for c in candles], dtype=float)


def _low(candles: list[Candle]) -> np.ndarray:
    return np.array([c.low for c in candles], dtype=float)


def _vol(candles: list[Candle]) -> np.ndarray:
    return np.array([c.volume for c in candles], dtype=float)


def sma(candles: list[Candle], period: int) -> list[float | None]:
    closes = _close(candles)
    out: list[float | None] = [None] * len(candles)
    if period <= 0 or len(closes) < period:
        return out
    cumsum = np.cumsum(closes)
    cumsum = np.insert(cumsum, 0, 0.0)
    for i in range(period - 1, len(closes)):
        out[i] = float((cumsum[i + 1] - cumsum[i + 1 - period]) / period)
    return out


def ema(candles: list[Candle], period: int) -> list[float | None]:
    closes = _close(candles)
    out: list[float | None] = [None] * len(candles)
    if period <= 0 or len(closes) < period:
        return out
    k = 2.0 / (period + 1)
    seed = float(np.mean(closes[:period]))
    out[period - 1] = seed
    prev = seed
    for i in range(period, len(candles)):
        prev = float(closes[i]) * k + prev * (1 - k)
        out[i] = prev
    return out


def rsi(candles: list[Candle], period: int = 14) -> list[float | None]:
    closes = _close(candles)
    out: list[float | None] = [None] * len(candles)
    if len(closes) < period + 1:
        return out
    deltas = np.diff(closes)
    gains = np.where(deltas > 0, deltas, 0.0)
    losses = np.where(deltas < 0, -deltas, 0.0)
    avg_gain = float(np.mean(gains[:period]))
    avg_loss = float(np.mean(losses[:period]))
    out[period] = _rsi_value(avg_gain, avg_loss)
    for i in range(period, len(deltas)):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period
        out[i + 1] = _rsi_value(avg_gain, avg_loss)
    return out


def _rsi_value(avg_gain: float, avg_loss: float) -> float:
    if avg_loss == 0:
        return 100.0
    rs = avg_gain / avg_loss
    return 100.0 - 100.0 / (1.0 + rs)


def macd(
    candles: list[Candle], fast: int = 12, slow: int = 26, signal: int = 9
) -> tuple[list[float | None], list[float | None], list[float | None]]:
    closes = _close(candles)
    n = len(candles)
    macd_line: list[float | None] = [None] * n
    if n < slow + signal:
        return macd_line, [None] * n, [None] * n
    ema_fast = _ema_arr(closes, fast)
    ema_slow = _ema_arr(closes, slow)
    diff = ema_fast - ema_slow
    for i in range(n):
        macd_line[i] = None if i < slow - 1 else float(diff[i])
    signal_line = _ema_on_defined(diff, slow - 1, signal)
    hist = [
        None if (m is None or s is None) else float(m - s)
        for m, s in zip(macd_line, signal_line)
    ]
    return macd_line, signal_line, hist


def _ema_arr(x: np.ndarray, period: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    if len(x) < period:
        return out
    k = 2.0 / (period + 1)
    out[period - 1] = np.mean(x[:period])
    for i in range(period, len(x)):
        out[i] = x[i] * k + out[i - 1] * (1 - k)
    return out


def _ema_on_defined(x: np.ndarray, start: int, period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(x)
    vals = x[start:]
    idx = 0
    while idx < len(vals) and np.isnan(vals[idx]):
        idx += 1
    if idx + period > len(vals):
        return out
    k = 2.0 / (period + 1)
    seed = float(np.mean(vals[idx : idx + period]))
    out[start + idx + period - 1] = seed
    prev = seed
    for i in range(idx + period, len(vals)):
        prev = float(vals[i]) * k + prev * (1 - k)
        out[start + i] = prev
    return out


def bollinger(
    candles: list[Candle], period: int = 20, std_mult: float = 2.0
) -> tuple[list[float | None], list[float | None], list[float | None]]:
    closes = _close(candles)
    mid = sma(candles, period)
    upper: list[float | None] = [None] * len(candles)
    lower: list[float | None] = [None] * len(candles)
    for i in range(len(candles)):
        if mid[i] is None:
            continue
        window = closes[i - period + 1 : i + 1]
        sd = float(np.std(window, ddof=0))
        upper[i] = float(mid[i]) + std_mult * sd
        lower[i] = float(mid[i]) - std_mult * sd
    return upper, mid, lower


# Incremental ATR memo keyed by (id(candles), period). The backtest engine
# passes one shared window list that only ever grows by append, so the TRs
# and the Wilder chain computed for a prefix stay valid forever — each call
# then only computes the few new bars instead of rescanning the whole window.
# Bounded FIFO (move-to-end on hit) so transient slices can't grow it unbounded.
_ATR_MEM: dict[tuple[int, int], tuple] = {}


def atr(candles: list[Candle], period: int = 14) -> list[float | None]:
    n = len(candles)
    if n < period + 1:
        return [None] * n
    key = (id(candles), period)
    ent = _ATR_MEM.pop(key, None)
    if ent is not None and ent[0] is candles and len(ent[2]) <= n:
        out, trs = ent[1], ent[2]
        m = len(trs)
        if m == 0:
            trs.append(candles[0].high - candles[0].low)
            m = 1
        for i in range(m, n):
            c = candles[i]
            p = candles[i - 1]
            trs.append(
                max(c.high - c.low, abs(c.high - p.close), abs(c.low - p.close))
            )
        mo = len(out)
        if mo < n:
            out.extend([None] * (n - mo))
        if out[period] is None:
            out[period] = float(np.mean(trs[1 : period + 1]))
        for i in range(max(mo, period + 1), n):
            out[i] = (out[i - 1] * (period - 1) + trs[i]) / period
        _ATR_MEM[key] = (candles, out, trs)
        return list(out)
    # full build — bit-identical to the original implementation
    trs: list[float] = [candles[0].high - candles[0].low]
    for i in range(1, n):
        c = candles[i]
        p = candles[i - 1]
        trs.append(max(c.high - c.low, abs(c.high - p.close), abs(c.low - p.close)))
    out: list[float | None] = [None] * n
    out[period] = float(np.mean(trs[1 : period + 1]))
    prev = out[period]
    for i in range(period + 1, n):
        prev = (prev * (period - 1) + trs[i]) / period
        out[i] = prev
    if len(_ATR_MEM) > 128:
        _ATR_MEM.pop(next(iter(_ATR_MEM)))
    _ATR_MEM[key] = (candles, out, trs)
    return list(out)


def vwap(candles: list[Candle]) -> list[float | None]:
    """Session-anchored VWAP: resets when the calendar day changes."""
    out: list[float | None] = [None] * len(candles)
    cum_pv = 0.0
    cum_v = 0.0
    prev_day: int | None = None
    for i, c in enumerate(candles):
        day = c.time // 86400
        if prev_day is not None and day != prev_day:
            cum_pv = 0.0
            cum_v = 0.0
        typical = (c.high + c.low + c.close) / 3.0
        cum_pv += typical * c.volume
        cum_v += c.volume
        out[i] = cum_pv / cum_v if cum_v > 0 else None
        prev_day = day
    return out


def supertrend(
    candles: list[Candle], period: int = 10, multiplier: float = 3.0
) -> tuple[list[float | None], list[int | None]]:
    """Returns (supertrend line, direction) where direction is 1=up/bull, -1=down/bear."""
    n = len(candles)
    line: list[float | None] = [None] * n
    direction: list[int | None] = [None] * n
    atrs = atr(candles, period)
    if n == 0 or atrs[-1] is None:
        return line, direction
    upper = [None] * n
    lower = [None] * n
    for i in range(n):
        if atrs[i] is None:
            continue
        hl2 = (candles[i].high + candles[i].low) / 2.0
        basic_upper = hl2 + multiplier * atrs[i]
        basic_lower = hl2 - multiplier * atrs[i]
        if i == 0 or upper[i - 1] is None:
            upper[i] = basic_upper
            lower[i] = basic_lower
            continue
        prev_close = candles[i - 1].close
        upper[i] = (
            basic_upper
            if (basic_upper < upper[i - 1] or prev_close > upper[i - 1])
            else upper[i - 1]
        )
        lower[i] = (
            basic_lower
            if (basic_lower > lower[i - 1] or prev_close < lower[i - 1])
            else lower[i - 1]
        )
        prev_dir = direction[i - 1] if direction[i - 1] is not None else 1
        if direction[i - 1] is None:
            direction[i] = 1
        elif prev_dir == 1:
            direction[i] = -1 if candles[i].close < lower[i] else 1
        else:
            direction[i] = 1 if candles[i].close > upper[i] else -1
        line[i] = upper[i] if direction[i] == -1 else lower[i]
    return line, direction


def stochastic(
    candles: list[Candle], k_period: int = 14, d_period: int = 3
) -> tuple[list[float | None], list[float | None]]:
    n = len(candles)
    k: list[float | None] = [None] * n
    for i in range(k_period - 1, n):
        window = candles[i - k_period + 1 : i + 1]
        hh = max(c.high for c in window)
        ll = min(c.low for c in window)
        k[i] = 50.0 if hh == ll else 100.0 * (candles[i].close - ll) / (hh - ll)
    d: list[float | None] = [None] * n
    for i in range(k_period - 1 + d_period - 1, n):
        window = [k[j] for j in range(i - d_period + 1, i + 1) if k[j] is not None]
        if window:
            d[i] = sum(window) / len(window)
    return k, d
