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


# ------------------------------------------------- realism: fees & margin


class MutableAdapter(FakeAdapter):
    """FakeAdapter whose quote price can be moved between assertions."""

    price = 100.0

    async def get_quote(self, symbol):
        import time as _time

        from quontra_api.marketdata.base import Quote

        return Quote(
            symbol=symbol,
            market=self.market,
            bid=self.price - 0.01,
            ask=self.price + 0.01,
            last=self.price,
            timestamp_ms=int(_time.time() * 1000),
            source="fake",
        )


async def test_market_fill_applies_slippage_and_commission(engine):
    quote = await engine.quote_price("crypto", "TEST:AAA")
    res = await engine.place_order(**base_kwargs(engine))
    assert res.ok
    px = res.order["price"]
    # buy pays 5 bps of slippage on top of the quote
    assert px == pytest.approx(quote * 1.0005, rel=1e-9)
    assert res.order["slippage_applied"] == pytest.approx(quote * 0.0005, rel=1e-6)
    # 10 bps commission on the filled notional (stored rounded to 6dp)
    assert res.order["commission"] == pytest.approx(px * 0.001, abs=1e-6)

    acct, positions = engine.apply_fill(
        account={"user_id": "u1", "balance": 100_000.0, "realized_pnl": 0.0},
        order={**res.order, "created_at": "t"},
        positions=[],
    )
    assert positions[0]["margin_held"] == pytest.approx(px / 5, abs=1e-6)
    assert positions[0]["commission_paid"] == pytest.approx(res.order["commission"])
    assert acct["balance"] == pytest.approx(100_000.0 - res.order["commission"])


async def test_sell_fill_slips_down(engine):
    quote = await engine.quote_price("crypto", "TEST:AAA")
    res = await engine.place_order(**base_kwargs(engine, side="sell"))
    assert res.ok
    assert res.order["price"] == pytest.approx(quote * 0.9995, rel=1e-9)


async def test_limit_order_rests_until_marketable():
    eng = PaperTradingEngine(MutableAdapter(), 100_000)
    res = await eng.place_order(
        **base_kwargs(eng, order_type="limit", price=95.0)
    )
    assert res.ok
    assert res.order["status"] == "open"
    assert res.order["price"] == 95.0
    assert res.order["commission"] == 0.0
    assert res.order["slippage_applied"] == 0.0

    # quote 100 > limit 95 → nothing to fill yet
    assert await eng.check_open_orders([res.order]) == []

    # market drops through the limit → fill at the limit price, no slippage
    eng.md.price = 94.0
    resolved = await eng.check_open_orders([res.order])
    assert len(resolved) == 1
    assert resolved[0]["action"] == "fill"
    assert resolved[0]["fill_price"] == 95.0

    acct, positions = eng.apply_fill(
        account={"user_id": "u1", "balance": 100_000.0, "realized_pnl": 0.0},
        order={**resolved[0], "status": "filled", "price": 95.0,
               "commission": eng.commission(95.0), "created_at": "t"},
        positions=[],
    )
    assert positions[0]["entry_price"] == 95.0
    assert acct["balance"] == pytest.approx(100_000.0 - eng.commission(95.0))


async def test_limit_order_expires_when_past_due():
    eng = PaperTradingEngine(MutableAdapter(), 100_000)
    past = "2020-01-01T00:00:00+00:00"
    res = await eng.place_order(
        **base_kwargs(eng, order_type="limit", price=95.0, expires_at=past)
    )
    assert res.order["status"] == "open"
    resolved = await eng.check_open_orders([res.order])
    assert len(resolved) == 1
    assert resolved[0]["action"] == "expire"


async def test_margin_held_blocks_overlevered_second_entry(engine):
    res = await engine.place_order(**base_kwargs(engine, quantity=100.0))
    assert res.ok
    acct, positions = engine.apply_fill(
        account={"user_id": "u1", "balance": 100_000.0, "realized_pnl": 0.0},
        order={**res.order, "created_at": "t"},
        positions=[],
    )
    held = positions[0]["margin_held"]
    assert held == pytest.approx(res.order["price"] * 100 / 5, abs=1e-6)

    # available = 100k - held; a second entry on a fresh symbol needing
    # slightly more margin than available must fail
    px = res.order["price"]
    res2 = await engine.place_order(
        **base_kwargs(engine, symbol="TEST:BBB", quantity=491_000.0 / px,
                      account_balance=100_000.0, open_positions=positions,
                      idempotency_key="k2")
    )
    assert not res2.ok
    assert "margin" in res2.error


async def test_india_requires_full_notional_margin(engine):
    # 1x market: margin == notional (limit at 120 is marketable vs ~112.72 quote)
    res = await engine.place_order(
        **base_kwargs(engine, market="india", symbol="RELIANCE", quantity=600.0,
                      price=120.0, order_type="limit", stop_loss=90.0)
    )
    assert res.ok
    assert res.order["status"] == "filled"
    assert res.order["margin_held"] == pytest.approx(72_000.0)

    res2 = await engine.place_order(
        **base_kwargs(engine, market="india", symbol="RELIANCE", quantity=900.0,
                      price=120.0, order_type="limit", stop_loss=90.0,
                      idempotency_key="k2")
    )
    assert not res2.ok
    assert "margin" in res2.error


async def test_close_charges_exit_commission_and_releases_margin(engine):
    res = await engine.place_order(**base_kwargs(engine))
    assert res.ok
    acct, positions = engine.apply_fill(
        account={"user_id": "u1", "balance": 100_000.0, "realized_pnl": 0.0},
        order={**res.order, "created_at": "t"},
        positions=[],
    )
    entry_comm = res.order["commission"]
    entry_px = positions[0]["entry_price"]
    assert acct["balance"] == pytest.approx(100_000.0 - entry_comm)

    close = await engine.place_order(
        **base_kwargs(engine, side="sell", quantity=1.0,
                      account_balance=float(acct["balance"]),
                      open_positions=positions, idempotency_key="k2")
    )
    assert close.ok
    exit_px = close.order["price"]
    exit_comm = close.order["commission"]
    acct2, positions2 = engine.apply_fill(
        account=acct, order={**close.order, "created_at": "t2"},
        positions=positions,
    )
    assert positions2 == []
    gross = (exit_px - entry_px) * 1.0
    assert acct2["realized_pnl"] == pytest.approx(
        gross - entry_comm - exit_comm, abs=1e-5
    )
    assert acct2["balance"] == pytest.approx(
        100_000.0 + gross - entry_comm - exit_comm, abs=1e-5
    )


def test_partial_close_splits_entry_commission(engine):
    order = {"id": "o1", "market": "india", "symbol": "RELIANCE", "side": "buy",
             "quantity": 10.0, "price": 100.0, "commission": 10.0,
             "created_at": "t"}
    acct = {"user_id": "u1", "balance": 100_000.0, "realized_pnl": 0.0}
    acct, pos = engine.apply_fill(account=acct, order=order, positions=[])
    assert pos[0]["commission_paid"] == 10.0
    assert pos[0]["margin_held"] == 1_000.0
    assert acct["balance"] == pytest.approx(99_990.0)

    partial = {"id": "o2", "market": "india", "symbol": "RELIANCE", "side": "sell",
               "quantity": 4.0, "price": 110.0, "commission": 5.0,
               "created_at": "t2"}
    acct2, pos2 = engine.apply_fill(account=acct, order=partial, positions=pos)
    assert pos2[0]["quantity"] == 6.0
    # 10 fee * 4/10 closed → 6 remain; margin scales down to 600 (1x market)
    assert pos2[0]["commission_paid"] == pytest.approx(6.0)
    assert pos2[0]["margin_held"] == pytest.approx(600.0)
    # pnl 40 − entry share 4 − exit share 5
    assert acct2["realized_pnl"] == pytest.approx(31.0)
    assert acct2["balance"] == pytest.approx(100_000.0 - 10.0 + 40.0 - 5.0)
