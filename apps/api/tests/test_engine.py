"""Analysis engine tests: validation, freshness, HOLD/NO TRADE, MTF conflicts."""

import pytest

from quontra_api.engine import AnalysisEngine, position_management_view
from quontra_api.marketdata import MarketDataError, TIMEFRAME_SECONDS
from tests.conftest import FakeAdapter, make_candles


@pytest.fixture
def engine(fake_adapter) -> AnalysisEngine:
    return AnalysisEngine(fake_adapter)


async def test_analyze_returns_valid_signal(engine):
    res = await engine.analyze(
        "crypto", "TEST:AAA", "supertrend", "1h", include_mtf=True
    )
    sig = res.signal
    assert sig["direction"] in ("BUY", "SELL", "HOLD", "NO TRADE")
    assert sig["instrument"] == "TEST:AAA"
    assert sig["timeframe"] == "1h"
    assert sig["strategy_name"]
    assert isinstance(sig["conditions_met"], list)
    assert isinstance(sig["conditions_failed"], list)
    assert 0 <= sig["confidence"] <= 100
    assert res.data_freshness_ms >= 0
    if sig["direction"] in ("BUY", "SELL"):
        assert sig["entry"] is not None
        assert sig["stop_loss"] is not None
        assert sig["targets"]
        assert sig["risk_reward"] and sig["risk_reward"] > 0
        assert sig["invalidation"]
    assert "context" in sig


async def test_analyze_refuses_unknown_strategy(engine):
    with pytest.raises(MarketDataError):
        await engine.analyze("crypto", "TEST:AAA", "bogus", "1h")


async def test_analyze_refuses_bad_timeframe(engine):
    with pytest.raises(MarketDataError):
        await engine.analyze("crypto", "TEST:AAA", "supertrend", "7m")


async def test_analyze_refuses_stale_data(fake_adapter):
    # adapter returns candles ending 10 hours ago → must refuse
    stale = make_candles(300)
    import time

    old_time = int(time.time()) - 36_000
    stale = [
        type(c)(time=old_time - (len(stale) - i) * 60, open=c.open, high=c.high,
                low=c.low, close=c.close, volume=c.volume)
        for i, c in enumerate(stale)
    ]
    fake_adapter.candles_data = stale
    eng = AnalysisEngine(fake_adapter)
    with pytest.raises(MarketDataError) as exc:
        await eng.analyze("crypto", "TEST:AAA", "supertrend", "1h")
    assert "Stale" in str(exc.value) or "stale" in str(exc.value).lower()


async def test_mtf_analysis_reports_timeframes(engine):
    res = await engine.analyze(
        "crypto", "TEST:AAA", "mtf", "1h",
        htf_timeframes=["4h", "1D"], include_mtf=True,
    )
    tfs = [a["timeframe"] for a in res.timeframe_analysis]
    assert "1D" in tfs and "4h" in tfs and "1h" in tfs
    for a in res.timeframe_analysis:
        assert a["trend"] in ("bullish", "bearish", "neutral", "unknown")
        assert isinstance(a["notes"], list)


async def test_context_contains_structure_and_levels(engine):
    res = await engine.analyze("crypto", "TEST:AAA", "sr", "1h", include_mtf=False)
    ctx = res.signal["context"]
    assert ctx["trend"] in ("bullish", "bearish", "neutral")
    assert isinstance(ctx["support_resistance"], list)
    assert "premium_discount" in ctx
    assert ctx["bars"] > 100


async def test_invalid_ohlc_rejected(fake_adapter):
    from quontra_api.marketdata.base import Candle
    import time

    bad = make_candles(200)
    # inject an invalid candle: high < close
    bad[100] = Candle(
        time=bad[100].time, open=bad[100].open, high=bad[100].close - 5,
        low=bad[100].low, close=bad[100].close, volume=bad[100].volume,
    )
    # refresh timestamps to be current
    now = int(time.time())
    bad = [type(c)(time=now - (len(bad) - i) * 60, open=c.open, high=c.high,
                   low=c.low, close=c.close, volume=c.volume)
           for i, c in enumerate(bad)]
    # re-inject invalid candle
    bad[100] = Candle(time=bad[100].time, open=bad[100].open, high=bad[100].close - 5,
                      low=bad[100].low, close=bad[100].close, volume=100)
    fake_adapter.candles_data = bad
    eng = AnalysisEngine(fake_adapter)
    with pytest.raises(MarketDataError):
        await eng.analyze("crypto", "TEST:AAA", "supertrend", "1h")


def test_hold_without_position_becomes_no_trade():
    assert position_management_view("HOLD", False) == "NO TRADE"
    assert position_management_view("HOLD", True) == "HOLD"


async def test_signal_has_ai_explanation_path(engine):
    from quontra_api.ai_explainer import explain_signal, render_template_explanation

    res = await engine.analyze("crypto", "TEST:AAA", "ema", "1h", include_mtf=False)
    out = await explain_signal(res.signal, res.signal.get("context"))
    assert out["explanation"]
    assert out["source"] in ("ai", "template")
    # template must never contain placeholders
    assert "None" not in out["explanation"] or "None" in str(res.signal)


def test_template_explanation_covers_all_directions():
    from quontra_api.ai_explainer import render_template_explanation

    base = {
        "instrument": "BTC", "strategy_name": "RSI", "timeframe": "1h",
        "entry": 100, "stop_loss": 95, "targets": [110], "risk_reward": 2.0,
        "confidence": 70, "conditions_met": ["RSI < 30"],
        "conditions_failed": ["no HTF filter"],
        "invalidation": "close below 95",
    }
    for d in ("BUY", "SELL", "HOLD", "NO TRADE"):
        text = render_template_explanation({**base, "direction": d})
        assert len(text) > 30
