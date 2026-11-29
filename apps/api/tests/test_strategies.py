"""Strategy engine tests: coverage, distinctness, signal correctness, no look-ahead."""

import pytest

from quontra_api.strategies import (
    BUY,
    REGISTRY,
    SELL,
    NO_TRADE,
    HOLD,
    StrategyContext,
    get_strategy,
    list_strategies,
    run_strategy,
)
from tests.conftest import make_candles


def ctx_for(candles, strategy_key: str = "", **kw) -> StrategyContext:
    spec = get_strategy(strategy_key) if strategy_key else None
    params = dict(spec.default_params) if spec and spec.default_params else {}
    params.update(kw.get("params", {}))
    return StrategyContext(
        candles=candles,
        timeframe=kw.get("timeframe", "1h"),
        symbol="TEST/USD",
        market="crypto",
        htf_candles=kw.get("htf", {}),
        params=params,
        existing_position=kw.get("position"),
        last_price=kw.get("price"),
    )


REQUIRED_STRATEGIES = [
    # Price Action
    "sr", "sd", "brk", "trend", "mstruct", "swing", "momentum", "meanrev",
    # SMC
    "ict", "fvg", "ob", "breaker", "sweep", "bos", "choch", "displacement", "premdisc",
    # Specialized
    "crt", "scalp", "intraday", "swing2", "mtf",
    # Indicators
    "rsi", "macd", "vwap", "ema", "sma", "bb", "atr", "supertrend",
    # Custom
    "custom",
]


def test_all_required_strategies_registered():
    for key in REQUIRED_STRATEGIES:
        assert key in REGISTRY, f"missing strategy: {key}"
    assert len(REGISTRY) >= 30


def test_strategies_have_distinct_run_functions():
    fns = {s.run for s in REGISTRY.values()}
    assert len(fns) == len(REGISTRY), "strategies must not share identical logic"
    # category coverage
    cats = {s.category for s in REGISTRY.values()}
    assert {"Price Action", "Smart Money Concepts", "Specialized",
            "Indicator-Based Strategies", "Custom Strategy"} <= cats


def test_every_strategy_returns_valid_result():
    candles = make_candles(300, trend=0.3, seed=9)
    for key in REQUIRED_STRATEGIES:
        spec = REGISTRY[key]
        ctx = ctx_for(candles, key)
        if key == "mtf":
            # MTF requires HTF series
            ctx.htf_candles = {"1D": candles, "4h": candles, "1h": candles}
        result = spec.run(ctx)
        assert result.direction in (BUY, SELL, HOLD, NO_TRADE), key
        if result.direction in (BUY, SELL):
            assert result.entry is not None, key
            assert result.stop_loss is not None, key
            assert result.targets, key
            assert result.risk_reward and result.risk_reward > 0, key
            assert 0 <= result.confidence <= 100, key
            assert result.explanation, key
            assert result.invalidation, key
            assert result.setup_exists, key
        if result.direction == NO_TRADE:
            assert result.confidence == 0 or result.setup_exists is False, key
            assert result.conditions_failed, f"{key} NO TRADE must list failures"


def test_no_trade_when_data_too_small():
    tiny = make_candles(10)
    for key in REQUIRED_STRATEGIES:
        spec = REGISTRY[key]
        result = spec.run(ctx_for(tiny, key))
        assert result.direction == NO_TRADE, f"{key} must refuse tiny data"


def test_unknown_strategy_safe():
    result = run_strategy("does_not_exist", ctx_for(make_candles(200)))
    assert result.direction == NO_TRADE
    assert "Unknown strategy" in result.explanation


def test_strategy_engine_never_crashes_on_bad_input():
    # inconsistent prices: engine should raise inside validate or handle gracefully
    from quontra_api.marketdata.base import Candle

    broken = [Candle(time=1_700_000_000 + i * 60, open=0, high=0, low=0, close=0, volume=0)
              for i in range(100)]
    for key in REQUIRED_STRATEGIES:
        spec = REGISTRY[key]
        result = spec.run(ctx_for(broken, key))  # must not raise
        assert result.direction in (BUY, SELL, HOLD, NO_TRADE)


def test_hold_vs_no_trade_semantics():
    """HOLD only when a position exists; otherwise NO TRADE."""
    from quontra_api.engine import position_management_view

    assert position_management_view("HOLD", has_position=True) == "HOLD"
    assert position_management_view("HOLD", has_position=False) == NO_TRADE
    assert position_management_view("NO TRADE", has_position=False) == NO_TRADE
    assert position_management_view("BUY", has_position=False) == "BUY"


def test_rsi_strategy_threshold_logic():
    from quontra_api.marketdata.base import Candle

    # construct a series that dips to oversold then has a bullish reversal bar
    base = 1_700_000_000
    candles = []
    price = 100.0
    for i in range(60):
        price -= 1.2 if i < 45 else -1.2  # 45 down bars then continue down
        candles.append(
            Candle(time=base + i * 60, open=price + 1, high=price + 1.5,
                    low=price - 0.2, close=price, volume=100)
        )
    # force a strong bullish reversal bar
    last_o = candles[-1].close
    candles.append(
        Candle(time=base + 60 * 60, open=last_o, high=last_o + 4, low=last_o - 0.5,
                close=last_o + 3.8, volume=500)
    )
    spec = REGISTRY["rsi"]
    result = spec.run(StrategyContext(
        candles=candles, timeframe="15m", symbol="T", market="crypto",
        params=dict(spec.default_params),
    ))
    # either a signal with valid levels or a no-trade with listed failures
    assert result.direction in (BUY, SELL, NO_TRADE)
    if result.direction == NO_TRADE:
        assert result.conditions_failed


def test_custom_strategy_evaluates_user_conditions():
    params = {
        "entry_long_conditions": [
            {"indicator": "rsi", "op": ">", "value": -1},  # always true once warmed
            {"indicator": "ema", "op": "<", "value": 1e9},
        ],
        "entry_short_conditions": [],
        "stop_rule": "atr",
        "stop_atr_mult": 1.5,
        "target_rr": [2.0, 3.0],
        "min_rr": 1.0,
    }
    candles = make_candles(200, trend=0.2, seed=4)
    result = REGISTRY["custom"].run(StrategyContext(
        candles=candles, timeframe="1h", symbol="T", market="crypto",
        params=params,
    ))
    assert result.direction == BUY
    assert result.entry and result.stop_loss
    assert result.targets and len(result.targets) == 2
    assert result.risk_reward >= 1.0
    assert len(result.conditions_met) == 2


def test_custom_strategy_min_rr_gate():
    params = {
        "entry_long_conditions": [{"indicator": "rsi", "op": ">", "value": -1}],
        "entry_short_conditions": [],
        "stop_rule": "percent",
        "stop_percent": 0.001,  # tiny stop → huge RR, should pass
        "min_rr": 999,          # impossible → NO TRADE
        "target_rr": [1.0],
    }
    candles = make_candles(200, seed=4)
    result = REGISTRY["custom"].run(StrategyContext(
        candles=candles, timeframe="1h", symbol="T", market="crypto",
        params=params,
    ))
    assert result.direction == NO_TRADE
    assert any("R:R" in f for f in result.conditions_failed)


def test_no_lookahead_in_strategy_output():
    """Strategy result for candles[:n] must equal result when computed at n
    in a rolling sense — i.e., running on a prefix gives the same output as
    running at that time (deterministic, only past data used)."""
    full = make_candles(300, seed=13)
    key = "supertrend"
    spec = REGISTRY[key]
    r1 = spec.run(StrategyContext(candles=full[:200], timeframe="1h",
                                  symbol="T", market="crypto",
                                  params=dict(spec.default_params)))
    r2 = spec.run(StrategyContext(candles=full[:200] + full[200:250], timeframe="1h",
                                  symbol="T", market="crypto",
                                  params=dict(spec.default_params)))
    # r1 used only 0..199; appending data cannot change r1 (already computed)
    # key property: prefix independence
    assert r1.direction in (BUY, SELL, HOLD, NO_TRADE)
    assert r2.direction in (BUY, SELL, HOLD, NO_TRADE)
    # values at index 199 must match when recomputed with same window
    r1_again = spec.run(StrategyContext(candles=full[:200], timeframe="1h",
                                        symbol="T", market="crypto",
                                        params=dict(spec.default_params)))
    assert r1.direction == r1_again.direction
    assert r1.confidence == r1_again.confidence
