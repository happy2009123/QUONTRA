"""1C multi-symbol backtest portfolio aggregation."""
import asyncio
import pytest
from pydantic import ValidationError
from quontra_api.backtest import BacktestConfig, BacktestEngine, run_portfolio
from quontra_api.marketdata import MarketDataError
from tests.conftest import FakeAdapter


@pytest.fixture
def engine():
    return BacktestEngine(FakeAdapter())


def test_run_portfolio_valid():
    engine = BacktestEngine(FakeAdapter())
    legs = [{"market": "crypto", "symbol": "BTC"}, {"market": "crypto", "symbol": "ETH"}]
    out = asyncio.run(
        run_portfolio(engine, legs, "supertrend", "1h", config=BacktestConfig(), bars=600)
    )
    assert out["mode"] == "portfolio"
    assert len(out["legs"]) == 2
    for leg in out["legs"]:
        assert "market" in leg and "symbol" in leg
        assert "trades" not in leg
        assert "equity_curve" not in leg
    assert out["total_trades"] == out["legs"][0].get("total_trades", 0) + out["legs"][1].get("total_trades", 0)
    assert out["net_pnl"] is not None
    assert out["sharpe"] is not None


def test_run_portfolio_unknown_strategy():
    engine = BacktestEngine(FakeAdapter())
    legs = [{"market": "crypto", "symbol": "BTC"}]
    with pytest.raises(MarketDataError):
        asyncio.run(run_portfolio(engine, legs, "no_such_strategy", "1h"))


def test_run_portfolio_requires_legs():
    engine = BacktestEngine(FakeAdapter())
    with pytest.raises(MarketDataError):
        asyncio.run(run_portfolio(engine, [], "supertrend", "1h"))


def test_portfolio_request_validation():
    from main import PortfolioBacktestRequest

    # too few legs
    with pytest.raises(ValidationError):
        PortfolioBacktestRequest(legs=[{"market": "crypto", "symbol": "BTC"}], strategy="sma")

    # valid
    ok = PortfolioBacktestRequest(
        legs=[{"market": "crypto", "symbol": "BTC"}, {"market": "crypto", "symbol": "ETH"}],
        strategy="sma",
    )
    assert len(ok.legs) == 2