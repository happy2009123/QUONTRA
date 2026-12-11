"""Screener endpoint: shape, market validation, cache behaviour."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import main as app_module
from main import app
from quontra_api.marketdata.base import Candle, Instrument, Market
from tests.conftest import FakeAdapter


@pytest.fixture
def client(monkeypatch):
    fake = FakeAdapter()
    monkeypatch.setitem(app_module.md_service.adapters, "crypto", fake)
    app_module._screener_cache.clear()
    with TestClient(app, raise_server_exceptions=True) as c:
        yield c
    app_module._screener_cache.clear()


@pytest.fixture
def fake_screen(monkeypatch):
    """Deterministic daily candles + instrument list for the screener."""
    calls = {"candles": 0}

    async def fake_instruments(market):
        return [
            Instrument(symbol="AAA", display="AAA Inc", market=Market.CRYPTO),
            Instrument(symbol="BBB", display="BBB Corp", market=Market.CRYPTO),
            Instrument(symbol="CCC", display="CCC Ltd", market=Market.CRYPTO),
        ]

    async def fake_candles(market, symbol, timeframe, limit=300, end_time=None):
        calls["candles"] += 1
        if symbol == "BBB":
            raise RuntimeError("provider hiccup")  # omitted from results
        # daily pair: prev close 100, today's close differs per symbol
        prev_close = 100.0
        today_close = {"AAA": 105.0, "CCC": 95.0}[symbol]
        day_open = 101.0
        return [
            Candle(time=1_700_000_000, open=prev_close, high=101, low=99, close=prev_close, volume=10),
            Candle(
                time=1_700_086_400,
                open=day_open,
                high=max(day_open, today_close) + 1,
                low=min(day_open, today_close) - 1,
                close=today_close,
                volume=1234,
            ),
        ]

    monkeypatch.setattr(app_module.md_service, "instruments", fake_instruments)
    monkeypatch.setattr(app_module.md_service, "candles", fake_candles)
    return calls


def test_screener_shape_and_failed_rows_omitted(client, fake_screen):
    r = client.get("/api/screener?market=crypto")
    assert r.status_code == 200
    body = r.json()
    assert body["market"] == "crypto"
    assert body["cached"] is False
    symbols = {row["symbol"] for row in body["rows"]}
    assert symbols == {"AAA", "CCC"}  # BBB provider failure skipped
    aaa = next(row for row in body["rows"] if row["symbol"] == "AAA")
    assert aaa["last"] == 105.0
    assert aaa["change_pct"] == pytest.approx(5.0)
    assert aaa["volume"] == 1234
    assert aaa["display"] == "AAA Inc"
    ccc = next(row for row in body["rows"] if row["symbol"] == "CCC")
    assert ccc["change_pct"] == pytest.approx(-5.0)


def test_screener_caches_second_call(client, fake_screen):
    first = client.get("/api/screener?market=crypto")
    assert first.json()["cached"] is False
    second = client.get("/api/screener?market=crypto")
    assert second.json()["cached"] is True
    assert second.json()["count"] == first.json()["count"]
    # cache hit → no additional provider candle fetches
    assert fake_screen["candles"] == 3


def test_screener_rejects_unknown_market(client):
    r = client.get("/api/screener?market=moon")
    assert r.status_code == 400


def test_screener_requires_authless_public_access(client):
    # screener is intentionally public (no JWT) — same as instruments/candles
    r = client.get("/api/screener?market=crypto&limit=5")
    assert r.status_code in (200, 502)
