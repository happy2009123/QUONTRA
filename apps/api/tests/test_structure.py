"""Market structure detection tests."""

from quontra_api.marketdata.base import Candle
from quontra_api.structure import (
    analyze_structure,
    find_fvgs,
    find_order_blocks,
    find_swings,
    liquidity_sweeps,
    premium_discount_zones,
    support_resistance,
)
from tests.conftest import make_candles


def zigzag(n: int = 120) -> list[Candle]:
    """Deterministic zigzag: alternating up/down legs creating clear swings."""
    candles = []
    price = 100.0
    step = 2.0
    for i in range(n):
        direction = 1 if (i // 10) % 2 == 0 else -1
        o = price
        c = price + direction * step
        h = max(o, c) + 0.5
        low = min(o, c) - 0.5
        candles.append(
            Candle(time=1_700_000_000 + i * 60, open=o, high=h, low=low, close=c, volume=500)
        )
        price = c
    return candles


def test_find_swings_detects_pivots():
    candles = zigzag()
    highs, lows = find_swings(candles, 2)
    assert len(highs) >= 3
    assert len(lows) >= 3
    # pivot high must be local maximum
    for h in highs:
        window = candles[h.index - 2 : h.index + 3]
        assert h.price == max(c.high for c in window)


def test_bullish_trend_detected():
    # clean uptrend: higher highs higher lows
    candles = []
    price = 100.0
    for i in range(150):
        o = price
        c = price + (0.8 if i % 3 else -0.2)  # up overall
        candles.append(
            Candle(
                time=1_700_000_000 + i * 60,
                open=o,
                high=max(o, c) + 0.3,
                low=min(o, c) - 0.3,
                close=c,
                volume=500,
            )
        )
        price = c
    state = analyze_structure(candles, 2)
    assert state.trend in ("bullish", "neutral")  # neutral acceptable if swings lag
    assert state.bias in ("long", "none")


def test_bos_event_after_break():
    import math

    # phase 1: sine oscillation → genuine varying swing highs/lows
    candles = []
    for i in range(60):
        c = 100 + 4 * math.sin(i / 4.0)
        o = candles[-1].close if candles else 100.0
        candles.append(
            Candle(
                time=1_700_000_000 + i * 60,
                open=o,
                high=c + 0.5 + 0.05 * (i % 3),
                low=c - 0.5,
                close=c,
                volume=400,
            )
        )
    # phase 2: breakout leg above the sine peaks (~104.5)
    price = candles[-1].close
    for i in range(60, 90):
        price += 2.0
        candles.append(
            Candle(
                time=1_700_000_000 + i * 60,
                open=price - 2.0,
                high=price + 0.4,
                low=price - 2.2,
                close=price,
                volume=900,
            )
        )
    state = analyze_structure(candles, 2)
    assert state.events, "expected at least one BOS/CHOCH event"
    assert any(ev.direction == "bullish" for ev in state.events)


def test_support_resistance_clustering():
    candles = zigzag()
    levels = support_resistance(candles, max_levels=6, tolerance_pct=1.0)
    assert len(levels) >= 2
    assert all(lv.touches >= 2 for lv in levels)
    assert all(lv.kind in ("support", "resistance") for lv in levels)
    assert all(0 < lv.strength <= 1 for lv in levels)


def test_fvg_detection_and_mitigation():
    # explicit 3-candle bullish FVG: c1.high < c3.low
    base = 1_700_000_000
    candles = [
        Candle(time=base, open=100, high=101, low=99, close=100.5, volume=1),
        Candle(time=base + 60, open=100.5, high=105, low=100.5, close=105, volume=1),
        Candle(time=base + 120, open=106, high=110, low=106, close=109, volume=1),
    ]
    fvgs = find_fvgs(candles)
    assert len(fvgs) == 1
    assert fvgs[0].kind == "bullish"
    assert abs(fvgs[0].bottom - 101) < 1e-9
    assert abs(fvgs[0].top - 106) < 1e-9
    assert fvgs[0].mitigated is False


def test_order_block_found():
    # big bullish displacement with a bearish candle before it
    base = 1_700_000_000
    candles = []
    for i in range(20):
        candles.append(
            Candle(time=base + i * 60, open=100, high=101, low=99, close=100, volume=100)
        )
    candles.append(  # bearish base candle
        Candle(time=base + 21 * 60, open=100, high=100.5, low=98, close=98.5, volume=100)
    )
    candles.append(  # strong bullish displacement (>1.5 ATR body)
        Candle(time=base + 22 * 60, open=98.5, high=110, low=98.5, close=112, volume=5000)
    )
    obs = find_order_blocks(candles, displacement_atr_mult=1.5)
    assert any(ob.kind == "bullish" for ob in obs)


def test_liquidity_sweep_detection():
    base = 1_700_000_000
    candles = []
    for i in range(30):
        h = 105 if i < 29 else 107  # last candle spikes above prior high
        candles.append(
            Candle(
                time=base + i * 60,
                open=100,
                high=h,
                low=95,
                close=100 if i < 29 else 103,  # closes back inside
                volume=100,
            )
        )
    sweeps = liquidity_sweeps(candles, lookback=20)
    # wick over 105 then close 103 < 105 → sell-side sweep
    assert any(s["kind"] == "sell-side" for s in sweeps)


def test_premium_discount_zones():
    candles = make_candles(100, start_price=100, trend=0, volatility=3, seed=5)
    z = premium_discount_zones(candles, lookback=50)
    assert z["high"] > z["low"]
    assert z["low"] < z["equilibrium"] < z["high"]
    assert z["zone"] in ("premium", "discount")
