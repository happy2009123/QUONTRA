"""API route tests: auth protection, strategies list, market data, rate limits."""

import pytest
from fastapi.testclient import TestClient

import main as app_module
from main import app
from tests.conftest import FakeAdapter


@pytest.fixture
def client(monkeypatch):
    # swap in fake adapter so no network calls are made
    fake = FakeAdapter()
    monkeypatch.setitem(app_module.md_service.adapters, "crypto", fake)
    with TestClient(app, raise_server_exceptions=True) as c:
        yield c


def test_health_reports_service_status(client):
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert "services" in body
    assert "hyperliquid" in body["services"]


def test_strategies_endpoint_lists_all(client):
    r = client.get("/api/strategies")
    assert r.status_code == 200
    body = r.json()
    assert body["count"] >= 30
    keys = {s["key"] for s in body["strategies"]}
    assert {"sr", "ict", "rsi", "custom", "mtf"} <= keys
    # categories present
    for c in ("Price Action", "Smart Money Concepts", "Indicator-Based Strategies"):
        assert c in body["categories"]
    # each strategy declares timeframes + description
    for s in body["strategies"]:
        assert s["timeframes"]
        assert s["description"]
        assert isinstance(s["recommended"], bool)
    # cross-market validated winners are flagged
    recommended = {s["key"] for s in body["strategies"] if s["recommended"]}
    assert {"swing", "breaker", "sd", "sma", "swing2"} <= recommended
    assert len(recommended) <= 10
    # market-aware recommendations: per-symbol validated sets
    r2 = client.get("/api/strategies?market=crypto&symbol=BTC")
    b2 = r2.json()
    assert b2["market_recommended"] == [
        "displacement", "swing", "intraday", "atr", "breaker"
    ]
    flagged = {s["key"] for s in b2["strategies"] if s["market_recommended"]}
    assert set(b2["market_recommended"]) == flagged
    # instrument symbols (BASE/QUOTE) resolve to the validated base key
    b5 = client.get("/api/strategies?market=crypto&symbol=BTC/USDT").json()
    assert b5["market_recommended"] == [
        "displacement", "swing", "intraday", "atr", "breaker"
    ]
    b6 = client.get("/api/strategies?market=forex&symbol=EUR/USD").json()
    assert b6["market_recommended"] == ["brk", "sd"]
    # unknown symbol falls back to the market union, unknown market to global
    b3 = client.get("/api/strategies?market=forex&symbol=GBP/USD").json()
    assert "brk" in b3["market_recommended"] and "sd" in b3["market_recommended"]
    b4 = client.get("/api/strategies?market=metals").json()
    assert set(b4["market_recommended"]) == recommended


def test_instruments_endpoint(client):
    r = client.get("/api/markets/crypto/instruments")
    assert r.status_code == 200
    body = r.json()
    assert body["market"] == "crypto"
    assert body["count"] >= 1
    assert body["instruments"][0]["symbol"]


def test_candles_endpoint_with_fake_adapter(client):
    r = client.get(
        "/api/markets/crypto/candles", params={"symbol": "TEST:AAA", "tf": "1h", "limit": 100}
    )
    assert r.status_code == 200
    body = r.json()
    assert body["count"] == 100
    assert len(body["candles"]) == 100
    c = body["candles"][0]
    assert {"time", "open", "high", "low", "close", "volume"} <= set(c.keys())
    # ordering ascending
    times = [x["time"] for x in body["candles"]]
    assert times == sorted(times)


def test_invalid_timeframe_rejected(client):
    r = client.get(
        "/api/markets/crypto/candles", params={"symbol": "X", "tf": "7m"}
    )
    assert r.status_code == 400


def test_candles_end_time_pages_older_history(client):
    """end_time returns only candles strictly before that unix second."""
    r = client.get(
        "/api/markets/crypto/candles",
        params={"symbol": "TEST:AAA", "tf": "1h", "limit": 100},
    )
    assert r.status_code == 200
    full = r.json()["candles"]
    assert len(full) == 100
    cut = full[50]["time"]
    r2 = client.get(
        "/api/markets/crypto/candles",
        params={"symbol": "TEST:AAA", "tf": "1h", "limit": 100, "end_time": cut},
    )
    assert r2.status_code == 200
    page = r2.json()["candles"]
    assert page, "expected an older page"
    times = [c["time"] for c in page]
    assert all(t < cut for t in times)
    assert times == sorted(times)


def test_quote_endpoint(client):
    r = client.get("/api/markets/crypto/quote", params={"symbol": "TEST:AAA"})
    assert r.status_code == 200
    q = r.json()
    assert q["last"] > 0
    assert q["bid"] <= q["ask"]


def test_analyze_requires_auth(client):
    r = client.post(
        "/api/analyze",
        json={"market": "crypto", "symbol": "T", "strategy": "rsi", "timeframe": "1h"},
    )
    assert r.status_code == 401


def test_backtest_requires_auth(client):
    r = client.post(
        "/api/backtest",
        json={"market": "crypto", "symbol": "T", "strategy": "rsi", "timeframe": "1h"},
    )
    assert r.status_code == 401


def test_paper_account_requires_auth(client):
    assert client.get("/api/paper/account").status_code == 401


def test_signals_require_auth(client):
    assert client.get("/api/signals").status_code == 401


def test_invalid_token_rejected(client, monkeypatch):
    # point auth at a known secret so the token is parsed and judged invalid
    from quontra_api.config import get_settings

    get_settings.cache_clear()
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "test-secret-for-unit-tests")
    get_settings.cache_clear()
    r = client.get(
        "/api/signals",
        headers={"Authorization": "Bearer not.a.realtoken"},
    )
    assert r.status_code == 401
    get_settings.cache_clear()


def test_market_status_endpoint(client):
    r = client.get("/api/markets/crypto/status")
    assert r.status_code == 200
    s = r.json()
    assert s["market"] == "crypto"
    assert "open" in s


def test_unconfigured_india_market_is_honest(client, monkeypatch):
    # a credentialed provider without a key → 503 with clear message, never fake data
    from quontra_api.marketdata.india import IndiaAdapter

    orig = app_module.md_service.adapters.get("india")
    app_module.md_service.adapters["india"] = IndiaAdapter(
        provider="upstox", api_key=""
    )
    try:
        r = client.get("/api/markets/india/instruments")
        assert r.status_code == 503
        assert "provider" in r.json()["detail"].lower()
    finally:
        app_module.md_service.adapters["india"] = orig


def test_default_india_provider_is_yahoo(client):
    # keyless Yahoo Finance feed is the honest default — instruments must list
    r = client.get("/api/markets/india/instruments")
    assert r.status_code == 200
    body = r.json()
    symbols = {i["symbol"] for i in body["instruments"]}
    assert {"NIFTY50", "BANKNIFTY", "SENSEX"} <= symbols


def test_default_forex_provider_is_yahoo(client):
    r = client.get("/api/markets/forex/instruments")
    assert r.status_code == 200
    body = r.json()
    symbols = {i["symbol"] for i in body["instruments"]}
    assert "EUR/USD" in symbols


def test_indices_market_lists_world_indices(client):
    r = client.get("/api/markets/indices/instruments")
    assert r.status_code == 200
    body = r.json()
    symbols = {i["symbol"] for i in body["instruments"]}
    assert {"SP500", "DJIA", "NASDAQ", "NIKKEI", "DAX", "FTSE100",
            "HANGSENG", "BOVESPA"} <= symbols
    assert body["count"] >= 30
    assert all(i["metadata"]["type"] == "index" for i in body["instruments"])


def test_websocket_connects(client):
    with client.websocket_connect("/ws/market") as ws:
        ws.send_text('{"op":"ping"}')
        msg = ws.receive_json()
        assert msg["type"] == "pong"


def test_websocket_subscribe_and_quote(client):
    with client.websocket_connect("/ws/market") as ws:
        ws.send_text('{"op":"subscribe","symbols":["TEST:AAA"]}')
        # cached quote may arrive immediately; heartbeat every 15s not waited here
        # send ping to confirm protocol alive
        ws.send_text('{"op":"ping"}')
        msg = ws.receive_json()
        assert msg["type"] in ("pong", "quote", "heartbeat")


def test_rate_limit_returns_429():
    # separate client instance to isolate counters
    from fastapi.testclient import TestClient
    from main import _rate

    _rate.clear()
    fake = FakeAdapter()
    orig = app_module.md_service.adapters.get("crypto")
    app_module.md_service.adapters["crypto"] = fake
    try:
        with TestClient(app) as c:
            status = 200
            for _ in range(130):
                r = c.get("/api/strategies")
                status = r.status_code
                if status == 429:
                    break
            assert status == 429, "rate limiter did not engage"
    finally:
        app_module.md_service.adapters["crypto"] = orig
        _rate.clear()


def test_rate_limit_keys_on_last_forwarded_for_hop():
    from fastapi.testclient import TestClient
    from main import RATE_LIMIT, _rate

    _rate.clear()
    try:
        with TestClient(app) as c:
            spoofed = {"X-Forwarded-For": "9.9.9.9, 10.0.0.1"}
            for _ in range(RATE_LIMIT):
                r = c.get("/api/strategies", headers=spoofed)
                assert r.status_code == 200
            # same trusted hop (spoofed prefix ignored) shares the bucket
            r = c.get("/api/strategies", headers={"X-Forwarded-For": "10.0.0.1"})
            assert r.status_code == 429
            # a different client still has its own bucket
            r = c.get("/api/strategies", headers={"X-Forwarded-For": "10.0.0.2"})
            assert r.status_code == 200
    finally:
        _rate.clear()


def _es256_token(sub: str = "user-es256"):
    import time as _time

    import jwt as pyjwt
    from cryptography.hazmat.primitives.asymmetric import ec

    private_key = ec.generate_private_key(ec.SECP256R1())
    now = int(_time.time())
    token = pyjwt.encode(
        {
            "sub": sub,
            "aud": "authenticated",
            "email": f"{sub}@example.com",
            "role": "authenticated",
            "iat": now,
            "exp": now + 3600,
        },
        private_key,
        algorithm="ES256",
    )
    return token, private_key.public_key()


class _FakeJWKS:
    def __init__(self, public_key):
        self._public_key = public_key

    def get_signing_key_from_jwt(self, _token):
        class _Key:
            pass

        k = _Key()
        k.key = self._public_key
        return k


def test_es256_session_token_accepted(client, monkeypatch):
    # Supabase signs user sessions with the project's ES256 key — must verify
    from quontra_api import auth as auth_mod

    token, public_key = _es256_token()
    monkeypatch.setattr(auth_mod, "_get_jwks_client", lambda: _FakeJWKS(public_key))
    r = client.get("/api/signals", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    assert r.json()["count"] == 0


def test_es256_token_wrong_key_rejected(client, monkeypatch):
    from cryptography.hazmat.primitives.asymmetric import ec

    from quontra_api import auth as auth_mod

    token, _ = _es256_token()
    other_pub = ec.generate_private_key(ec.SECP256R1()).public_key()
    monkeypatch.setattr(auth_mod, "_get_jwks_client", lambda: _FakeJWKS(other_pub))
    r = client.get("/api/signals", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401


def test_unsupported_alg_rejected(client):
    import base64
    import json

    def b64(obj) -> str:
        raw = json.dumps(obj, separators=(",", ":")).encode()
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

    forged = (
        f"{b64({'alg': 'HS512', 'typ': 'JWT'})}."
        f"{b64({'sub': 'x', 'aud': 'authenticated', 'exp': 4102444800})}.sig"
    )
    r = client.get("/api/signals", headers={"Authorization": f"Bearer {forged}"})
    assert r.status_code == 401
    assert "HS512" in r.json()["detail"]
