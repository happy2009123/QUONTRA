"""Indicator engine correctness tests."""

import math

from quontra_api.indicators import (
    atr,
    bollinger,
    ema,
    macd,
    rsi,
    sma,
    stochastic,
    supertrend,
    vwap,
)
from tests.conftest import make_candles


def test_sma_constant_series():
    candles = [c for c in make_candles(100, start_price=50, trend=0, volatility=0)]
    # zero volatility still has sin drift; use exact constant instead
    from quontra_api.marketdata.base import Candle

    flat = [
        Candle(time=1_700_000_000 + i * 60, open=10, high=10, low=10, close=10, volume=1)
        for i in range(60)
    ]
    s = sma(flat, 10)
    assert s[9] is not None
    assert abs(s[9] - 10) < 1e-9
    assert all(v is None for v in s[:9])


def test_ema_warmup_and_convergence():
    from quontra_api.marketdata.base import Candle

    flat = [
        Candle(time=1_700_000_000 + i * 60, open=20, high=20, low=20, close=20, volume=1)
        for i in range(80)
    ]
    e = ema(flat, 10)
    assert e[9] is not None and abs(e[9] - 20) < 1e-9
    assert abs(e[-1] - 20) < 1e-9
    assert e[5] is None


def test_rsi_bounds_and_extremes():
    # strictly rising series → RSI near 100
    from quontra_api.marketdata.base import Candle

    rising = [
        Candle(
            time=1_700_000_000 + i * 60,
            open=100 + i,
            high=102 + i,
            low=99 + i,
            close=101 + i,
            volume=1,
        )
        for i in range(60)
    ]
    r = rsi(rising, 14)
    assert r[-1] is not None
    assert 90 < r[-1] <= 100
    assert all(v is None for v in r[:14])

    falling = [
        Candle(
            time=1_700_000_000 + i * 60,
            open=100 - i,
            high=102 - i,
            low=99 - i,
            close=99 - i,
            volume=1,
        )
        for i in range(60)
    ]
    rf = rsi(falling, 14)
    assert rf[-1] is not None and rf[-1] < 10


def test_macd_signal_relationship():
    candles = make_candles(200, trend=0.4, volatility=1.0)
    line, sig, hist = macd(candles, 12, 26, 9)
    # warmed-up values should be floats and hist == line - sig
    for i in range(40, len(candles)):
        if line[i] is not None and sig[i] is not None:
            assert abs(hist[i] - (line[i] - sig[i])) < 1e-9


def test_atr_positive_and_warmup():
    candles = make_candles(100)
    a = atr(candles, 14)
    assert a[14] is not None
    assert all(v is None or v > 0 for v in a)
    assert a[0] is None and a[13] is None


def test_bollinger_ordering():
    candles = make_candles(100)
    upper, mid, lower = bollinger(candles, 20, 2.0)
    for i in range(20, len(candles)):
        if upper[i] is not None:
            assert upper[i] >= mid[i] >= lower[i]


def test_vwap_session_reset():
    from quontra_api.marketdata.base import Candle

    day1 = [
        Candle(time=86400 + i * 60, open=10, high=11, low=9, close=10, volume=100)
        for i in range(10)
    ]
    day2 = [
        Candle(time=172800 + i * 60, open=20, high=21, low=19, close=20, volume=100)
        for i in range(5)
    ]
    series = vwap(day1 + day2)
    # day1 VWAP ≈ typical price 10
    assert abs(series[9] - 10) < 0.01
    # day2 resets to ≈20 not a blend of both days
    assert abs(series[-1] - 20) < 0.01


def test_supertrend_direction_flips():
    # choppy data forces both directions; up-only data never flips by design
    candles = make_candles(300, trend=0, volatility=6.0, seed=8)
    line, direction = supertrend(candles, 10, 2.0)
    assert any(d == 1 for d in direction if d is not None)
    assert any(d == -1 for d in direction if d is not None)
    # line always positive
    assert all(v is None or v > 0 for v in line)


def test_stochastic_bounds():
    candles = make_candles(100)
    k, d = stochastic(candles, 14, 3)
    for v in k:
        if v is not None:
            assert 0 <= v <= 100
    for v in d:
        if v is not None:
            assert 0 <= v <= 100


def test_ema_is_faster_than_sma():
    candles = make_candles(120, trend=0.5, seed=11)
    e = ema(candles, 10)
    s = sma(candles, 10)
    # EMA weights recent prices more → reacts faster to a rising series
    i = len(candles) - 1
    assert e[i] is not None and s[i] is not None
    # on trending data EMA stays closer to price than SMA
    price = candles[i].close
    assert abs(e[i] - price) <= abs(s[i] - price) + 1e-6
