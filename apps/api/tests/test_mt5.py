"""MT5 integration: bridge data hygiene, signal pipeline, store rules, routes.

SIGNAL-ONLY guarantee is enforced here too: a test scans the integration
sources for any order-execution identifiers.
"""
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import main as app_module
from main import app
from quontra_api.backtest import BacktestEngine
from quontra_api.marketdata import TIMEFRAME_SECONDS
from quontra_api.mt5 import normalize_rows, resolve_symbol
from quontra_api.mt5_signals import (
    SignalStore,
    build_mt5_signal,
    performance_stats,
)
from tests.conftest import FakeAdapter, make_candles


# --------------------------------------------------------------- bridge data
def _rows(n=10, start=1_700_000_000, step=3600, dup=False, bad=False):
    rows = []
    for i in range(n):
        t = start + i * step
        rows.append(
            {"time": t, "open": 100 + i, "high": 101 + i, "low": 99 + i,
             "close": 100.5 + i, "tick_volume": 10 + i}
        )
    if dup:
        rows.append(dict(rows[-1]))  # same timestamp → duplicate
    if bad:
        rows.append({"time": start - step, "open": 0, "high": 0, "low": 0,
                     "close": 0, "tick_volume": 0})
        rows.append({"time": start - 2 * step, "open": 1, "high": 0.5,
                     "low": 2, "close": 1, "tick_volume": 1})  # impossible OHLC → clamped
    return rows


def test_normalize_rows_sorts_dedupes_and_validates():
    rows = list(reversed(_rows(10, dup=True, bad=True)))
    out = normalize_rows(rows, TIMEFRAME_SECONDS["1h"])
    times = [c.time for c in out["candles"]]
    assert times == sorted(times)
    assert out["duplicates"] == 1
    assert out["dropped"] == 1  # zero-price row
    for c in out["candles"]:
        assert c.high >= max(c.open, c.close)
        assert c.low <= min(c.open, c.close)


def test_normalize_rows_detects_gaps_and_freshness():
    rows = _rows(5)
    del rows[2]  # gap of one bar
    out = normalize_rows(rows, TIMEFRAME_SECONDS["1h"])
    assert out["missing"] == 1
    assert out["fresh"] is False  # old fixed timestamps


def test_resolve_symbol_suffix_mapping():
    available = ["EURUSD.raw", "BTCUSDm", "XAUUSD"]
    assert resolve_symbol("EURUSD", available) == "EURUSD.raw"
    assert resolve_symbol("eurusd", available) == "EURUSD.raw"
    assert resolve_symbol("BTCUSD", available) == "BTCUSDm"
    assert resolve_symbol("XAUUSD", available) == "XAUUSD"
    assert resolve_symbol("NOPE", available) is None


# ------------------------------------------------------------- signal build
def test_signal_has_complete_schema_and_honest_confidence():
    import asyncio

    candles = make_candles(300, trend=0.4, seed=9)
    by_tf = {"1h": candles, "4h": candles, "1D": candles}
    sig = asyncio.run(
        build_mt5_signal("EURUSD", "1h", by_tf, BacktestEngine(FakeAdapter()))
    )
    for key in (
        "id", "instrument", "timeframe", "direction", "strategy", "entry_zone",
        "stop_loss", "take_profit", "risk_reward", "reasoning", "confidence",
        "confidence_method", "regime", "evidence", "invalidation",
        "created_at", "expires_at", "status",
    ):
        assert key in sig, f"missing {key}"
    assert sig["direction"] in ("BUY", "SELL", "HOLD")
    assert 0 <= sig["confidence"] <= 100
    assert sig["expires_at"] > sig["created_at"]
    assert "NOT a probability" in sig["confidence_method"]
    assert sig["invalidation"]
    if sig["direction"] == "HOLD":
        assert sig["entry_zone"] is None
    else:
        assert sig["stop_loss"] is not None and sig["take_profit"]
        assert sig["risk_reward"] is not None


def test_signal_insufficient_candles_is_hold():
    import asyncio

    sig = asyncio.run(
        build_mt5_signal("EURUSD", "1h", {"1h": make_candles(30)}, BacktestEngine(FakeAdapter()))
    )
    assert sig["direction"] == "HOLD"
    assert sig["confidence"] == 5
    assert "insufficient" in sig["reasoning"].lower()


# --------------------------------------------------------------- store rules
def _sig(**over):
    now = int(time.time())
    base = {
        "id": "s1", "instrument": "EURUSD", "timeframe": "1h", "direction": "BUY",
        "status": "active", "created_at": now, "expires_at": now + 3600,
        "stop_loss": 1.05,
    }
    base.update(over)
    return base


def test_store_user_isolation():
    st = SignalStore()
    st.add("user-a", _sig(id="a1"))
    st.add("user-b", _sig(id="b1", instrument="GBPUSD"))
    assert [s["id"] for s in st.list_for("user-a")] == ["a1"]
    assert [s["id"] for s in st.list_for("user-b")] == ["b1"]
    assert st.get("user-a", "b1") is None  # cannot cross users
    assert st.update("user-a", "b1", {"status": "cancelled"}) is None


def test_store_duplicate_prevention():
    st = SignalStore()
    first, dup1 = st.add("u", _sig(id="x1"))
    again, dup2 = st.add("u", _sig(id="x2"))
    assert dup1 is False and dup2 is True
    assert again["id"] == "x1"
    # opposite side is a different signal
    _, dup3 = st.add("u", _sig(id="x3", direction="SELL"))
    assert dup3 is False
    # HOLD is never deduped
    _, dup4 = st.add("u", _sig(id="x4", direction="HOLD"))
    assert dup4 is False


def test_store_sweep_expires_and_invalidates():
    st = SignalStore()
    now = int(time.time())
    st.add("u", _sig(id="old", expires_at=now - 1))
    st.add("u", _sig(id="busted", instrument="BTCUSD", stop_loss=100.0))
    changed = st.sweep(now, {"BTCUSD": 99.0})
    statuses = {s["id"]: s["status"] for s in changed}
    assert statuses.get("old") == "expired"
    assert statuses.get("busted") == "invalidated"


def test_performance_stats():
    stats = performance_stats(
        [{"pnl_pct": 2.0}, {"pnl_pct": -1.0}, {"pnl_pct": 0.5}]
    )
    assert stats["trades"] == 3
    assert stats["wins"] == 2
    assert stats["win_rate"] == pytest.approx(2 / 3, abs=1e-4)
    assert stats["total_pnl_pct"] == pytest.approx(1.5)


# ------------------------------------------------------- no execution code
def test_no_order_execution_identifiers_in_mt5_sources():
    api_dir = Path(__file__).resolve().parents[1]
    forbidden = [
        "order_send",
        "order_check",
        "positions_modify",
        "order_close",
        "position_close",
        "trade_request",
    ]
    for rel in ("quontra_api/mt5.py", "quontra_api/mt5_signals.py"):
        src = (api_dir / rel).read_text(encoding="utf-8")
        for name in forbidden:
            assert name not in src, f"{name} found in {rel} - execution is forbidden"


# --------------------------------------------------------------- API routes
class FakeBridge:
    available = True

    def __init__(self, fresh=True):
        self.fresh = fresh

    async def status(self):
        return {
            "available": True,
            "connected": True,
            "terminal": {"name": "FakeMT5", "company": "Fake Broker", "build": 4000},
            "account": {"login_masked": "***42", "server": "Demo", "currency": "USD"},
        }

    async def instruments(self):
        return [{"symbol": "EURUSD.raw", "display": "Euro", "path": "Forex", "visible": True}]

    async def quote(self, symbol):
        return {"symbol": "EURUSD.raw", "bid": 1.1, "ask": 1.1002, "spread": 2,
                "time": 0, "digits": 5, "point": 0.00001}

    async def spec(self, symbol):
        return {"symbol": "EURUSD.raw", "digits": 5, "volume_min": 0.01}

    async def candles(self, symbol, timeframe, limit=200):
        return {"candles": make_candles(300, trend=0.4, seed=9),
                "duplicates": 0, "missing": 0, "dropped": 0,
                "fresh": self.fresh, "last_age_s": 30,
                "symbol": "EURUSD.raw", "timeframe": timeframe}


@pytest.fixture
def mt5_client(monkeypatch):
    monkeypatch.delenv("MT5_BRIDGE_TOKEN", raising=False)
    monkeypatch.setattr(app_module, "mt5_bridge", FakeBridge())
    monkeypatch.setattr(app_module, "mt5_signals", SignalStore())
    app_module._mt5_trades.clear()
    with TestClient(app) as c:
        yield c


def test_mt5_status_and_instruments(mt5_client):
    r = mt5_client.get("/api/mt5/status")
    assert r.status_code == 200
    assert r.json()["connected"] is True
    r = mt5_client.get("/api/mt5/instruments")
    assert r.status_code == 200
    assert r.json()["instruments"][0]["symbol"] == "EURUSD.raw"


def test_mt5_analyze_signal_execute_result_flow(mt5_client):
    r = mt5_client.post("/api/mt5/analyze", json={"symbol": "EURUSD", "timeframe": "1h"})
    assert r.status_code == 200, r.text
    sig = r.json()
    assert sig["duplicate"] is False
    assert sig["direction"] in ("BUY", "SELL", "HOLD")
    sid = sig["id"]

    # duplicate prevention within the hour (same side, non-HOLD)
    if sig["direction"] != "HOLD":
        r2 = mt5_client.post("/api/mt5/analyze", json={"symbol": "EURUSD", "timeframe": "1h"})
        assert r2.status_code == 200
        assert r2.json()["duplicate"] is True

    r = mt5_client.get("/api/mt5/signals")
    assert r.status_code == 200
    assert any(s["id"] == sid for s in r.json()["signals"])

    r = mt5_client.post(f"/api/mt5/signals/{sid}/execute", json={"entry_zone": None, "entry_price": 1.1})
    assert r.status_code == 200
    assert r.json()["status"] == "executed"

    r = mt5_client.post(
        f"/api/mt5/signals/{sid}/result",
        json={"entry_price": 1.1, "exit_price": 1.11, "exit_reason": "manual tp"},
    )
    assert r.status_code == 200
    trade = r.json()
    sign = 1 if trade["direction"] == "BUY" else -1
    assert trade["pnl_pct"] == pytest.approx(0.909 * sign, abs=1e-2)

    r = mt5_client.get("/api/mt5/performance")
    assert r.status_code == 200
    assert r.json()["trades"] == 1


def test_mt5_analyze_rejects_stale_feed(monkeypatch):
    monkeypatch.delenv("MT5_BRIDGE_TOKEN", raising=False)
    monkeypatch.setattr(app_module, "mt5_bridge", FakeBridge(fresh=False))
    monkeypatch.setattr(app_module, "mt5_signals", SignalStore())
    with TestClient(app) as c:
        r = c.post("/api/mt5/analyze", json={"symbol": "EURUSD", "timeframe": "1h"})
        assert r.status_code == 409


def test_mt5_analyze_503_when_bridge_unavailable(monkeypatch):
    class DeadBridge(FakeBridge):
        available = False

    monkeypatch.delenv("MT5_BRIDGE_TOKEN", raising=False)
    monkeypatch.setattr(app_module, "mt5_bridge", DeadBridge())
    with TestClient(app) as c:
        r = c.post("/api/mt5/analyze", json={"symbol": "EURUSD", "timeframe": "1h"})
        assert r.status_code == 503
