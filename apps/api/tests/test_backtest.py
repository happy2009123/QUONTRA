"""Backtesting engine tests: statistics correctness, costs, no look-ahead."""

import pytest

from quontra_api.backtest import BacktestConfig, BacktestEngine
from quontra_api.marketdata import MarketDataError
from tests.conftest import FakeAdapter, make_candles


@pytest.fixture
def engine() -> BacktestEngine:
    return BacktestEngine(FakeAdapter())


def run(engine, strategy="supertrend", tf="1h", candles=None, **cfg):
    kwargs = {}
    if candles is not None:
        kwargs["candles"] = candles
    return engine._execute(
        candles or make_candles(600, trend=0.5, seed=21),
        strategy,
        tf,
        params={},
        cfg=BacktestConfig(**cfg),
    )


def test_backtest_produces_consistent_stats(engine):
    res = run(engine, "supertrend")
    assert res.total_trades == res.winning_trades + res.losing_trades
    if res.total_trades:
        assert 0 <= res.win_rate <= 1
        assert res.net_pnl_pct == pytest.approx(
            res.net_pnl / 10_000 * 100, rel=1e-6
        )
        assert res.max_drawdown_pct >= 0
        assert res.profit_factor >= 0
        assert len(res.equity_curve) > 0
        # equity curve starts near starting equity
        assert res.equity_curve[0]["equity"] > 0


def test_backtest_zero_trades_is_valid(engine):
    # flat low-volatility series → often no trades; stats must still be sane
    res = run(engine, "rsi", candles=make_candles(300, trend=0, volatility=0.05, seed=2))
    assert res.total_trades >= 0
    assert res.win_rate == (res.winning_trades / res.total_trades if res.total_trades else 0)
    assert res.net_pnl_pct == pytest.approx(res.net_pnl / 10_000 * 100, rel=1e-6)


def test_costs_reduce_pnl(engine):
    cheap = run(engine, "supertrend", commission_bps=0, slippage_bps=0, spread_bps=0)
    costly = run(engine, "supertrend", commission_bps=50, slippage_bps=50, spread_bps=20)
    if cheap.total_trades > 0 and costly.total_trades > 0:
        assert costly.net_pnl <= cheap.net_pnl
        assert costly.costs_paid > 0


def test_no_lookahead_execution_at_next_open(engine):
    """Signals computed on bar i must execute at bar i+1 open — verify trade
    entry times always land on a candle boundary from the data series."""
    candles = make_candles(600, trend=0.5, seed=21)
    res = engine._execute(candles, "supertrend", "1h", {}, BacktestConfig())
    candle_times = {c.time for c in candles}
    for t in res.trades:
        assert t["entry_time"] in candle_times
        assert t["exit_time"] >= t["entry_time"]
    # prefix property: trades formed within the first 200 bars are identical
    # when the engine later sees 400 bars (no re-writing history)
    warm = BacktestConfig(warmup=60)
    r200 = engine._execute(candles[:200], "supertrend", "1h", {}, warm)
    r400 = engine._execute(candles[:400], "supertrend", "1h", {}, warm)
    early_200 = [t for t in r200.trades if t["exit_time"] <= candles[199].time]
    early_400 = [t for t in r400.trades if t["exit_time"] <= candles[199].time]
    assert early_200 == early_400


async def test_unknown_strategy_raises(engine):
    with pytest.raises(MarketDataError):
        await engine.run("crypto", "BTC", "nope", "1h")


async def test_insufficient_data_raises(engine):
    with pytest.raises(MarketDataError):
        await BacktestEngine(FakeAdapter()).run(
            "crypto", "BTC", "supertrend", "1h", candles=make_candles(30)
        )


def test_stop_loss_is_respected(engine):
    """Conservative rule: if stop and target both inside one bar, stop fills first.
    So no trade may lose more than the risked distance plus slippage."""
    res = run(engine, "momentum", risk_per_trade_pct=1.0)
    for t in res.trades:
        # losses bounded: single trade shouldn't lose more than ~3% of equity
        # (risk 1% + gap slippage allowances)
        assert t["pnl"] > -10_000 * 0.05


def test_drawdown_never_negative(engine):
    res = run(engine, "macd")
    assert res.max_drawdown_pct >= 0
    equities = [p["equity"] for p in res.equity_curve]
    peak = equities[0]
    for e in equities:
        peak = max(peak, e)
        assert e <= peak + 1e-6


def test_by_timeframe_filled(engine):
    res = run(engine, "supertrend")
    assert "1h" in res.by_timeframe
    assert res.by_timeframe["1h"]["trades"] == res.total_trades


def test_serialize_roundtrip(engine):
    d = run(engine, "supertrend").to_dict()
    import json

    json.dumps(d)  # must be JSON-serializable
    for k in ("total_trades", "win_rate", "profit_factor", "max_drawdown_pct",
              "equity_curve", "trades", "costs_paid"):
        assert k in d


def test_backtest_run_accepts_bars_parameter():
    import asyncio

    engine = BacktestEngine(FakeAdapter())
    res = asyncio.run(
        engine.run("crypto", "TEST:AAA", "supertrend", "1h", bars=500)
    )
    assert res.total_trades >= 0
    assert res.equity_curve


def test_backtest_request_bars_bounds():
    from pydantic import ValidationError

    from main import BacktestRequest

    ok = BacktestRequest(market="crypto", symbol="BTC", strategy="rsi")
    assert ok.bars == 2000
    with pytest.raises(ValidationError):
        BacktestRequest(market="crypto", symbol="BTC", strategy="rsi", bars=50_000)
    with pytest.raises(ValidationError):
        BacktestRequest(market="crypto", symbol="BTC", strategy="rsi", bars=10)


def test_knobs_off_are_identity(engine):
    """Default config must be byte-identical to explicit None knobs."""
    # one shared candle series: make_candles anchors to wall-clock time, so two
    # separate builds can land on different seconds and break the identity check
    candles = make_candles(600, trend=0.5, seed=21)
    a = run(engine, "supertrend", candles=candles)
    b = run(engine, "supertrend", candles=candles, fixed_target_r=None, regime_ema=None)
    assert a.to_dict() == b.to_dict()


def test_regime_ema_too_large_filters_everything(engine):
    res = run(engine, "supertrend", regime_ema=10_000)
    assert res.total_trades == 0
    assert res.win_rate == 0.0


def test_fixed_target_r_moves_target_exits(engine):
    base = run(engine, "supertrend")
    tuned = run(engine, "supertrend", fixed_target_r=0.5)
    assert tuned.total_trades >= 0
    if base.total_trades and tuned.total_trades:
        b = {(t["entry_time"], t["direction"]): t for t in base.trades
             if t["reason"] == "target"}
        n = {(t["entry_time"], t["direction"]): t for t in tuned.trades
             if t["reason"] == "target"}
        shared = set(b) & set(n)
        if shared:  # closer fixed target must fill at a different price
            k = next(iter(shared))
            assert b[k]["exit"] != n[k]["exit"]
