"""Paper trading engine tests: fills, sizing, idempotency, P&L."""

import pytest

from quontra_api.marketdata import MarketDataError
from quontra_api.paper import PaperTradingEngine
from tests.conftest import FakeAdapter


@pytest.fixture
def engine() -> PaperTradingEngine:
    return PaperTradingEngine(FakeAdapter(), starting_balance=100_000)


def base_kwargs(engine, **over):
    kw = dict(
        user_id="u1",
        market="crypto",
        symbol="TEST:AAA",
        side="buy",
        quantity=1.0,
        order_type="market",
        stop_loss=90.0,
        take_profit=None,
        risk_pct=1.0,
        account_balance=100_000.0,
        open_positions=[],
        idempotency_key="k1",
        existing_keys=set(),
    )
    kw.update(over)
    return kw


async def test_market_order_fills(engine):
    res = await engine.place_order(**base_kwargs(engine))
    assert res.ok
    assert res.order["status"] == "filled"
    assert res.order["price"] > 0
    assert res.order["quantity"] == 1.0


async def test_duplicate_idempotency_key_rejected(engine):
    res1 = await engine.place_order(**base_kwargs(engine))
    assert res1.ok
    res2 = await engine.place_order(
        **base_kwargs(engine, existing_keys={"k1"})
    )
    assert not res2.ok
    assert "Duplicate" in res2.error


async def test_invalid_side_rejected(engine):
    res = await engine.place_order(**base_kwargs(engine, side="hold"))
    assert not res.ok


async def test_invalid_market_rejected(engine):
    res = await engine.place_order(**base_kwargs(engine, market="stocks"))
    assert not res.ok
    assert res.error == "invalid market"


async def test_indices_market_accepted(engine):
    res = await engine.place_order(
        **base_kwargs(engine, market="indices", symbol="SP500")
    )
    assert res.ok
    assert res.order["market"] == "indices"

async def test_risk_based_sizing(engine):
    # equity 100k, risk 1% = 1000; entry 100, stop 90 → risk 10/unit → qty 100
    res = await engine.place_order(
        **base_kwargs(engine, quantity=None, stop_loss=90.0, price=100.0,
                      order_type="limit")
    )
    assert res.ok
    assert res.order["quantity"] == pytest.approx(100.0, rel=1e-6)
    assert res.order["sizing_mode"] == "risk_1.0pct"


async def test_no_stop_requires_explicit_quantity(engine):
    res = await engine.place_order(
        **base_kwargs(engine, quantity=None, stop_loss=None, price=100.0,
                      order_type="limit")
    )
    assert not res.ok


async def test_leverage_cap_enforced(engine):
    # crypto allows up to 5x equity; 10x must fail
    res = await engine.place_order(
        **base_kwargs(engine, quantity=8_000.0, price=100.0, order_type="limit",
                      stop_loss=95.0)
    )
    # 8000*100 = 800k = 8x > 5x → rejected
    assert not res.ok
    assert "leverage" in res.error


def test_open_then_close_pnl(engine):
    acct = {"user_id": "u1", "balance": 100_000.0, "realized_pnl": 0.0}
    order = {
        "id": "o1", "user_id": "u1", "idempotency_key": "a", "market": "crypto",
        "symbol": "S", "side": "buy", "type": "market", "quantity": 10.0,
        "price": 100.0, "status": "filled", "created_at": "2026-01-01T00:00:00Z",
        "stop_loss": 90.0,
    }
    acct, positions = engine.apply_fill(account=acct, order=order, positions=[])
    assert len(positions) == 1
    assert acct["balance"] == 100_000.0  # crypto: no balance deduction on open

    # close at 110 → +10/unit * 10 = +100
    close_order = {**order, "id": "o2", "side": "sell", "price": 110.0}
    acct2, positions2 = engine.apply_fill(account=acct, order=close_order, positions=positions)
    assert positions2 == []
    assert acct2["balance"] == pytest.approx(100_100.0)
    assert acct2["realized_pnl"] == pytest.approx(100.0)


def test_short_pnl_calculation(engine):
    acct = {"user_id": "u1", "balance": 100_000.0, "realized_pnl": 0.0}
    open_order = {
        "id": "o1", "market": "crypto", "symbol": "S", "side": "sell",
        "quantity": 5.0, "price": 200.0, "created_at": "t",
    }
    acct, pos = engine.apply_fill(account=acct, order=open_order, positions=[])
    assert pos[0]["side"] == "short"
    # cover at 180 → +20/unit*5 = +100
    cover = {**open_order, "id": "o2", "side": "buy", "price": 180.0}
    acct2, pos2 = engine.apply_fill(account=acct, order=cover, positions=pos)
    assert pos2 == []
    assert acct2["realized_pnl"] == pytest.approx(100.0)


def test_fifo_partial_close(engine):
    acct = {"user_id": "u1", "balance": 50_000.0, "realized_pnl": 0.0}
    o = {"market": "india", "symbol": "RELIANCE", "side": "buy", "quantity": 10.0,
         "price": 100.0, "created_at": "t", "id": "x"}
    acct, pos = engine.apply_fill(account=acct, order=o, positions=[])
    # india: notional 1000 ≤ balance → ok, balance unchanged until close
    assert acct["balance"] == 50_000.0
    partial = {**o, "id": "y", "side": "sell", "quantity": 4.0, "price": 110.0}
    acct2, pos2 = engine.apply_fill(account=acct, order=partial, positions=pos)
    assert len(pos2) == 1
    assert pos2[0]["quantity"] == 6.0
    assert acct2["realized_pnl"] == pytest.approx(40.0)  # +10 * 4


def test_unrealized_pnl(engine):
    long_p = {"side": "long", "quantity": 10.0, "entry_price": 100.0}
    short_p = {"side": "short", "quantity": 10.0, "entry_price": 100.0}
    assert engine.unrealized(long_p, 105.0) == pytest.approx(50.0)
    assert engine.unrealized(long_p, 95.0) == pytest.approx(-50.0)
    assert engine.unrealized(short_p, 95.0) == pytest.approx(50.0)


def test_performance_stats(engine):
    closed = [
        {"realized_pnl": 100},
        {"realized_pnl": -50},
        {"realized_pnl": 200},
        {"realized_pnl": -100},
    ]
    perf = engine.performance(closed)
    assert perf["total_trades"] == 4
    assert perf["winning_trades"] == 2
    assert perf["losing_trades"] == 2
    assert perf["win_rate"] == 0.5
    assert perf["profit_factor"] == pytest.approx(300 / 150, rel=1e-6)
    assert perf["net_realized"] == pytest.approx(150)


async def test_stale_quote_blocks_fill(engine):
    from quontra_api.marketdata.base import Quote, Market
    import time

    class StaleAdapter(FakeAdapter):
        async def get_quote(self, symbol):
            return Quote(
                symbol=symbol, market=Market.CRYPTO, bid=1, ask=1, last=1,
                timestamp_ms=int(time.time() * 1000) - 600_000, source="stale",
                stale=True,
            )

    stale_engine = PaperTradingEngine(StaleAdapter(), 100_000)
    res = await stale_engine.place_order(**base_kwargs(stale_engine))
    assert not res.ok
    assert "stale" in res.error


async def test_check_exits_detects_sl_tp(engine):
    px = await engine.quote_price("crypto", "TEST:AAA")

    # long whose take-profit sits below current price → TP must trigger
    tp_pos = [
        {"id": "1", "symbol": "TEST:AAA", "market": "crypto", "side": "long",
         "quantity": 1.0, "entry_price": px * 0.9, "stop_loss": px * 0.5,
         "take_profit": px * 0.95, "closed_at": None}
    ]
    triggered = await engine.check_exits(tp_pos)
    assert len(triggered) == 1
    assert triggered[0]["exit_reason"] == "take_profit"

    # long whose stop sits above current price → SL triggers first
    sl_pos = [
        {"id": "2", "symbol": "TEST:AAA", "market": "crypto", "side": "long",
         "quantity": 1.0, "entry_price": px * 0.5, "stop_loss": px * 1.5,
         "take_profit": px * 10, "closed_at": None}
    ]
    triggered = await engine.check_exits(sl_pos)
    assert len(triggered) == 1
    assert triggered[0]["exit_reason"] == "stop_loss"

    # no exits when both levels are far away
    calm = [
        {"id": "3", "symbol": "TEST:AAA", "market": "crypto", "side": "long",
         "quantity": 1.0, "entry_price": px, "stop_loss": px * 0.1,
         "take_profit": px * 10, "closed_at": None}
    ]
    assert await engine.check_exits(calm) == []
