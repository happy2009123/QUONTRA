"""Alert engine: threshold firing, crosses, indicator conditions, re-arm.

Covers quontra_api.alerts (13 conditions) via the app-level _check_alerts
wrapper plus direct route validation for POST /api/alerts.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

import main as app_module
from main import app
from quontra_api.alerts import CONDITIONS, check_alerts, get_spec
from quontra_api.marketdata.base import Candle, MarketDataError


class FakeDb:
    configured = True

    def __init__(self, rows: list[dict]) -> None:
        self.rows = rows
        self.selects: list[tuple[str, dict]] = []
        self.updates: list[tuple[str, dict, dict]] = []
        self.inserts: list[tuple[str, dict]] = []

    async def select(self, table, params, order=None, limit=None):
        self.selects.append((table, dict(params)))
        if table == "price_alerts" and params.get("status") == "in.(active,triggered)":
            return [r for r in self.rows if r.get("status") in ("active", "triggered")]
        return []

    async def update(self, table, params, patch):
        self.updates.append((table, dict(params), dict(patch)))
        if table != "price_alerts":
            return
        rid = str(params.get("id") or "").removeprefix("eq.")
        want = str(params.get("status") or "").removeprefix("eq.")
        for r in self.rows:
            if r.get("id") == rid and (not want or r.get("status") == want):
                r.update(patch)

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


def _candles(closes: list[float], volumes: list[float] | None = None) -> list[Candle]:
    out = []
    for i, c in enumerate(closes):
        v = 1000.0 if volumes is None else float(volumes[i])
        out.append(
            Candle(
                time=1_700_000_000 + i * 3600,
                open=c,
                high=c,
                low=c,
                close=c,
                volume=v,
            )
        )
    return out


def _wire(
    monkeypatch,
    db: FakeDb,
    quote_last: float | None,
    notified: list,
    candles: list[Candle] | None = None,
    candles_error: bool = False,
) -> None:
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

    async def candles_fn(market, symbol, timeframe, limit=150, end_time=None):
        if candles_error:
            raise MarketDataError("candles down")
        return candles or []

    monkeypatch.setattr(app_module.md_service, "candles", candles_fn)

    async def notify(kind, title, payload, user_id=None):
        notified.append((kind, title, user_id, payload))

    monkeypatch.setattr(app_module, "notify", notify)


# ---------------------------------------------------------------- registry


def test_registry_has_13_conditions():
    assert len(CONDITIONS) == 13
    assert set(CONDITIONS) == {
        "above", "below", "crosses_above", "crosses_below",
        "pct_change_up", "pct_change_down",
        "rsi_above", "rsi_below",
        "macd_bullish", "macd_bearish",
        "sma_cross_above", "sma_cross_below",
        "volume_spike",
    }
    with pytest.raises(ValueError):
        get_spec("moon_phase")


# ---------------------------------------------------------------- level conditions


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
    assert patch["last_fired_at"]
    assert patch["fire_count"] == 1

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
    assert payload["condition"] == "above"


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


def test_only_active_and_triggered_rows_are_selected(monkeypatch):
    db = FakeDb([])
    _wire(monkeypatch, db, 101.0, [])

    asyncio.run(app_module._check_alerts())

    assert db.selects == [("price_alerts", {"status": "in.(active,triggered)"})]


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


# ---------------------------------------------------------------- crosses


def test_crosses_above_records_price_on_first_tick(monkeypatch):
    db = FakeDb([_alert(condition="crosses_above")])
    _wire(monkeypatch, db, 101.0, [])

    asyncio.run(app_module._check_alerts())

    # no prior tick → no fire, but the level is recorded for the next tick
    assert len(db.updates) == 1
    assert db.updates[0][2] == {"last_price": 101.0}
    assert db.rows[0]["status"] == "active"


def test_crosses_above_fires_on_second_tick(monkeypatch):
    row = _alert(condition="crosses_above", last_price=99.0)
    db = FakeDb([row])
    _wire(monkeypatch, db, 101.0, [])

    asyncio.run(app_module._check_alerts())

    fired = [u for u in db.updates if u[2].get("status") == "triggered"]
    assert len(fired) == 1
    assert fired[0][2]["triggered_price"] == 101.0


def test_crosses_above_does_not_fire_without_a_cross(monkeypatch):
    # price was already above the level last tick and still is
    db = FakeDb([_alert(condition="crosses_above", last_price=105.0)])
    _wire(monkeypatch, db, 106.0, [])

    asyncio.run(app_module._check_alerts())

    assert all(u[2].get("status") != "triggered" for u in db.updates)


def test_crosses_below_fires_on_drop(monkeypatch):
    db = FakeDb([_alert(condition="crosses_below", last_price=101.0)])
    _wire(monkeypatch, db, 99.0, [])

    asyncio.run(app_module._check_alerts())

    fired = [u for u in db.updates if u[2].get("status") == "triggered"]
    assert len(fired) == 1
    assert fired[0][2]["triggered_price"] == 99.0


# ---------------------------------------------------------------- re-arm + cooldown


def _iso(minutes_ago: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)).isoformat()


def test_rearm_after_cooldown_and_immediate_refire(monkeypatch):
    db = FakeDb(
        [
            _alert(
                status="triggered",
                last_fired_at=_iso(120),  # cooldown is 60m
                fire_count=1,
            )
        ]
    )
    _wire(monkeypatch, db, 101.0, [])

    asyncio.run(app_module._check_alerts())

    # re-arm back to active, then the still-true level fires again this tick
    assert len(db.updates) == 2
    assert db.updates[0][1]["status"] == "eq.triggered"
    assert db.updates[0][2] == {"status": "active"}
    assert db.updates[1][2]["status"] == "triggered"
    assert db.updates[1][2]["fire_count"] == 2
    assert db.rows[0]["status"] == "triggered"


def test_rearm_blocked_within_cooldown(monkeypatch):
    db = FakeDb(
        [
            _alert(
                status="triggered",
                last_fired_at=_iso(5),  # cooldown is 60m
                fire_count=1,
            )
        ]
    )
    _wire(monkeypatch, db, 101.0, [])

    asyncio.run(app_module._check_alerts())

    # still cooling down: no re-arm, no second fire, no notification
    assert db.updates == []
    assert db.inserts == []


def test_legacy_triggered_row_uses_triggered_at_for_cooldown(monkeypatch):
    # pre-0006 rows have no last_fired_at — fall back to triggered_at
    db = FakeDb(
        [_alert(status="triggered", triggered_at=_iso(120), fire_count=1)]
    )
    _wire(monkeypatch, db, 99.0, [])  # condition no longer true → re-arm only

    asyncio.run(app_module._check_alerts())

    assert len(db.updates) == 1
    assert db.updates[0][2] == {"status": "active"}
    assert db.rows[0]["status"] == "active"


# ---------------------------------------------------------------- candle conditions


def test_rsi_above_fires_on_overbought(monkeypatch):
    rising = [100.0 + i for i in range(40)]  # RSI == 100
    db = FakeDb([_alert(condition="rsi_above", price=70.0)])
    _wire(monkeypatch, db, 140.0, [], candles=_candles(rising))

    asyncio.run(app_module._check_alerts())

    fired = [u for u in db.updates if u[2].get("status") == "triggered"]
    assert len(fired) == 1
    assert fired[0][2]["triggered_price"] == pytest.approx(100.0)


def test_rsi_below_does_not_fire_on_uptrend(monkeypatch):
    rising = [100.0 + i for i in range(40)]
    db = FakeDb([_alert(condition="rsi_below", price=30.0)])
    _wire(monkeypatch, db, 140.0, [], candles=_candles(rising))

    asyncio.run(app_module._check_alerts())

    assert all(u[2].get("status") != "triggered" for u in db.updates)


def test_rsi_period_comes_from_params(monkeypatch):
    # a period too large for the series → data unavailable → no fire, no crash
    rising = [100.0 + i for i in range(20)]
    db = FakeDb(
        [_alert(condition="rsi_above", price=70.0, params={"period": 500})]
    )
    _wire(monkeypatch, db, 140.0, [], candles=_candles(rising))

    asyncio.run(app_module._check_alerts())

    assert db.updates == []


def test_candles_failure_skips_candle_conditions(monkeypatch):
    db = FakeDb([_alert(condition="rsi_above", price=70.0)])
    _wire(monkeypatch, db, 140.0, [], candles_error=True)

    asyncio.run(app_module._check_alerts())

    assert db.updates == []
    assert db.inserts == []


def test_volume_spike_fires(monkeypatch):
    volumes = [1000.0] * 30 + [5000.0]  # 5x average
    closes = [100.0] * 31
    db = FakeDb([_alert(condition="volume_spike", price=3.0)])
    _wire(monkeypatch, db, 100.0, [], candles=_candles(closes, volumes))

    asyncio.run(app_module._check_alerts())

    fired = [u for u in db.updates if u[2].get("status") == "triggered"]
    assert len(fired) == 1
    assert fired[0][2]["triggered_price"] == pytest.approx(5.0)


def test_sma_cross_above_fires(monkeypatch):
    # flat history, one dip bar, then live price jumps above the SMA
    closes = [100.0] * 60 + [99.0, 100.0]
    db = FakeDb([_alert(condition="sma_cross_above", price=0.0)])
    _wire(monkeypatch, db, 105.0, [], candles=_candles(closes))

    asyncio.run(app_module._check_alerts())

    fired = [u for u in db.updates if u[2].get("status") == "triggered"]
    assert len(fired) == 1


def test_sma_cross_above_quiet_when_price_stays_flat(monkeypatch):
    closes = [100.0] * 62  # never dips below its own SMA
    db = FakeDb([_alert(condition="sma_cross_above", price=0.0)])
    _wire(monkeypatch, db, 100.0, [], candles=_candles(closes))

    asyncio.run(app_module._check_alerts())

    assert all(u[2].get("status") != "triggered" for u in db.updates)


def test_pct_change_up_fires(monkeypatch):
    closes = [100.0 + i * 0.5 for i in range(25)]  # +12% over the window
    db = FakeDb([_alert(condition="pct_change_up", price=5.0)])
    _wire(monkeypatch, db, 112.0, [], candles=_candles(closes))

    asyncio.run(app_module._check_alerts())

    fired = [u for u in db.updates if u[2].get("status") == "triggered"]
    assert len(fired) == 1
    assert fired[0][2]["triggered_price"] == pytest.approx(12.0, abs=0.01)


def test_pct_change_down_fires_on_drop(monkeypatch):
    closes = [120.0 - i * 0.5 for i in range(25)]  # about -10%
    db = FakeDb([_alert(condition="pct_change_down", price=5.0)])
    _wire(monkeypatch, db, 108.0, [], candles=_candles(closes))

    asyncio.run(app_module._check_alerts())

    fired = [u for u in db.updates if u[2].get("status") == "triggered"]
    assert len(fired) == 1


def test_macd_bullish_cross_fires(monkeypatch):
    # accelerating decline keeps macd below signal, final bar snaps it above
    closes = [100.0 - 0.01 * i * i for i in range(46)]
    closes += [closes[-1] + 8.0]
    db = FakeDb([_alert(condition="macd_bullish", price=0.0)])
    _wire(monkeypatch, db, closes[-1], [], candles=_candles(closes))

    asyncio.run(app_module._check_alerts())

    fired = [u for u in db.updates if u[2].get("status") == "triggered"]
    assert len(fired) == 1


def test_macd_bearish_cross_fires(monkeypatch):
    # accelerating rally keeps macd above signal, final bar snaps it below
    closes = [100.0 + 0.01 * i * i for i in range(46)]
    closes += [closes[-1] - 8.0]
    db = FakeDb([_alert(condition="macd_bearish", price=0.0)])
    _wire(monkeypatch, db, closes[-1], [], candles=_candles(closes))

    asyncio.run(app_module._check_alerts())

    fired = [u for u in db.updates if u[2].get("status") == "triggered"]
    assert len(fired) == 1


def test_check_alerts_direct_call_uses_injected_deps(monkeypatch):
    db = FakeDb([_alert()])
    _wire(monkeypatch, db, 101.0, [])

    asyncio.run(check_alerts(db=db, md=app_module.md_service, notify=app_module.notify))

    assert len(db.updates) == 1


# ---------------------------------------------------------------- route validation


@pytest.fixture
def client(monkeypatch):
    from tests.conftest import FakeAdapter

    fake = FakeAdapter()
    monkeypatch.setitem(app_module.md_service.adapters, "crypto", fake)
    with TestClient(app, raise_server_exceptions=True) as c:
        yield c


def test_create_alert_rejects_unknown_condition(client):
    r = client.post(
        "/api/alerts",
        json={"market": "crypto", "symbol": "BTC", "condition": "moon_phase", "price": 1},
    )
    assert r.status_code == 400
    assert "unknown condition" in r.json()["detail"]


def test_create_alert_requires_price_for_level_condition(client):
    r = client.post(
        "/api/alerts",
        json={"market": "crypto", "symbol": "BTC", "condition": "above"},
    )
    assert r.status_code == 400
    assert "price" in r.json()["detail"]


def test_create_alert_accepts_thresholdless_condition_without_price(client):
    r = client.post(
        "/api/alerts",
        json={
            "market": "crypto",
            "symbol": "BTC",
            "condition": "macd_bullish",
            "note": "momentum turn",
            "cooldown_minutes": 30,
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "active"
    assert body["condition"] == "macd_bullish"


def test_create_alert_accepts_indicator_condition_with_params(client):
    r = client.post(
        "/api/alerts",
        json={
            "market": "crypto",
            "symbol": "BTC",
            "condition": "rsi_above",
            "price": 75,
            "params": {"period": 21},
            "cooldown_minutes": 15,
        },
    )
    assert r.status_code == 200
    assert r.json()["condition"] == "rsi_above"


def test_create_alert_maps_check_constraint_to_400(client, monkeypatch):
    async def boom(table, row):
        raise RuntimeError(
            'supabase insert price_alerts: {"code":"23514","message":'
            '"new row for relation \\"price_alerts\\" violates check constraint"}'
        )

    monkeypatch.setattr(app_module.db, "insert", boom)
    r = client.post(
        "/api/alerts",
        json={"market": "crypto", "symbol": "BTC", "condition": "crosses_above", "price": 999},
    )
    assert r.status_code == 400
    assert "0006_alerts_v2" in r.json()["detail"]


def test_create_alert_legacy_fallback_constraint_error_maps_to_400(client, monkeypatch):
    calls = {"n": 0}

    async def boom(table, row):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError(
                "supabase insert price_alerts: Could not find the 'params' "
                "column of 'price_alerts' in the schema cache"
            )
        raise RuntimeError(
            '{"code":"23514","message":"new row for relation '
            '\\"price_alerts\\" violates check constraint"}'
        )

    monkeypatch.setattr(app_module.db, "insert", boom)
    r = client.post(
        "/api/alerts",
        json={"market": "crypto", "symbol": "BTC", "condition": "rsi_above", "price": 75},
    )
    assert r.status_code == 400
    assert calls["n"] == 2
    assert "0006_alerts_v2" in r.json()["detail"]
