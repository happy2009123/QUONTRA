"""Price-alert evaluation: threshold firing, idempotence, feed + notify fan-out."""

from __future__ import annotations

import asyncio

import pytest

import main as app_module
from quontra_api.marketdata.base import MarketDataError


class FakeDb:
    configured = True

    def __init__(self, rows: list[dict]) -> None:
        self.rows = rows
        self.selects: list[tuple[str, dict]] = []
        self.updates: list[tuple[str, dict, dict]] = []
        self.inserts: list[tuple[str, dict]] = []

    async def select(self, table, params, order=None, limit=None):
        self.selects.append((table, dict(params)))
        if table == "price_alerts" and params.get("status") == "eq.active":
            return list(self.rows)
        return []

    async def update(self, table, params, patch):
        self.updates.append((table, dict(params), dict(patch)))

    async def insert(self, table, row):
        self.inserts.append((table, dict(row)))


def _alert(**over) -> dict:
    row = {
        "id": "a1",
        "user_id": "u1",
        "market": "crypto",
        "symbol": "BTC/USDT",
        "condition": "above",
        "price": 100.0,
        "note": "breakout level",
        "status": "active",
    }
    row.update(over)
    return row


def _wire(monkeypatch, db: FakeDb, quote_last: float | None, notified: list) -> None:
    monkeypatch.setattr(app_module, "db", db)

    class _Q:
        pass

    async def quote(market, symbol):
        if quote_last is None:
            raise MarketDataError("provider down")
        q = _Q()
        q.last = quote_last
        return q

    monkeypatch.setattr(app_module.md_service, "quote", quote)

    async def notify(kind, title, payload, user_id=None):
        notified.append((kind, title, user_id, payload))

    monkeypatch.setattr(app_module, "notify", notify)


def test_alert_fires_when_price_crosses(monkeypatch):
    db = FakeDb([_alert()])
    notified: list = []
    _wire(monkeypatch, db, 101.0, notified)

    asyncio.run(app_module._check_alerts())

    assert len(db.updates) == 1
    table, params, patch = db.updates[0]
    assert table == "price_alerts"
    # idempotence guard: only fires if still active
    assert params == {"id": "eq.a1", "status": "eq.active"}
    assert patch["status"] == "triggered"
    assert patch["triggered_price"] == 101.0
    assert patch["triggered_at"]

    feed_rows = [r for t, r in db.inserts if t == "activity_feed"]
    assert len(feed_rows) == 1
    assert feed_rows[0]["kind"] == "alert"
    assert feed_rows[0]["symbol"] == "BTC/USDT"
    assert feed_rows[0]["meta"]["alert_id"] == "a1"

    assert len(notified) == 1
    kind, title, user_id, payload = notified[0]
    assert kind == "alert"
    assert user_id == "u1"
    assert payload["price"] == 101.0
    assert payload["target"] == 100.0


def test_alert_not_fired_below_threshold(monkeypatch):
    db = FakeDb([_alert()])
    _wire(monkeypatch, db, 99.9, [])

    asyncio.run(app_module._check_alerts())

    assert db.updates == []
    assert db.inserts == []


def test_below_condition_fires_on_drop(monkeypatch):
    db = FakeDb([_alert(condition="below", price=100.0)])
    _wire(monkeypatch, db, 99.0, [])

    asyncio.run(app_module._check_alerts())

    assert len(db.updates) == 1
    assert db.updates[0][2]["triggered_price"] == 99.0


def test_quote_failure_skips_tick_without_firing(monkeypatch):
    db = FakeDb([_alert()])
    _wire(monkeypatch, db, None, [])

    asyncio.run(app_module._check_alerts())

    # provider down → nothing fired, nothing notified; retried next tick
    assert db.updates == []
    assert db.inserts == []


def test_only_active_rows_are_selected(monkeypatch):
    db = FakeDb([])
    _wire(monkeypatch, db, 101.0, [])

    asyncio.run(app_module._check_alerts())

    assert db.selects == [("price_alerts", {"status": "eq.active"})]


def test_multiple_alerts_share_one_quote_fetch(monkeypatch):
    db = FakeDb(
        [
            _alert(id="a1", price=100.0),
            _alert(id="a2", price=90.0),  # same market/symbol
            _alert(id="a3", market="forex", symbol="EUR/USD", price=1.1),
        ]
    )
    calls: list[str] = []

    class _Q:
        last = 101.0

    async def quote(market, symbol):
        calls.append(f"{market}:{symbol}")
        return _Q()

    monkeypatch.setattr(app_module, "db", db)
    monkeypatch.setattr(app_module.md_service, "quote", quote)

    async def notify(kind, title, payload, user_id=None):
        pass

    monkeypatch.setattr(app_module, "notify", notify)

    asyncio.run(app_module._check_alerts())

    # one quote per unique (market, symbol)
    assert sorted(calls) == ["crypto:BTC/USDT", "forex:EUR/USD"]
    # a1 (100 <= 101) and a2 (90 <= 101) fire; EUR/USD 101 >= 1.1 also fires
    fired = {u[1]["id"].removeprefix("eq.") for u in db.updates}
    assert fired == {"a1", "a2", "a3"}
