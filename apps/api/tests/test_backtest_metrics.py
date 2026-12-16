"""1C risk-metric correctness for backtest engine."""
import json
import pytest
from quontra_api.backtest import (
    BacktestConfig, BacktestEngine, equity_metrics, bars_per_year,
)
from quontra_api.marketdata import MarketDataError
from tests.conftest import FakeAdapter, make_candles


@pytest.fixture
def engine():
    return BacktestEngine(FakeAdapter())


def test_engine_result_includes_risk_fields(engine):
    res = engine._execute(
        make_candles(600, trend=0.5, seed=21), "supertrend", "1h", {}, BacktestConfig()
    )
    d = res.to_dict()
    for key in ("sharpe", "sortino", "calmar", "cagr_pct", "expectancy", "exposure_pct"):
        assert key in d, f"missing {key} in to_dict()"
    if res.total_trades:
        assert d["expectancy"] == pytest.approx(res.net_pnl / res.total_trades, rel=1e-6)
    # JSON-serialisable
    json.dumps(d)  # raises if any float is NaN/inf that wasn't capped


def test_exposure_pct_bounds(engine):
    res = engine._execute(
        make_candles(300, trend=0, volatility=0.05, seed=2), "rsi", "1h", {}, BacktestConfig()
    )
    assert 0 <= res.exposure_pct <= 100