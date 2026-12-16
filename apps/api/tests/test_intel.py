"""Autonomous intelligence loop: tools, agents, orchestrator, guard, accuracy."""
import asyncio

import pytest

from quontra_api.backtest import BacktestEngine
from quontra_api.intel.evaluation import accuracy_stats, evaluate_outcome
from quontra_api.intel.guard import ExecutionGuard, Limits
from quontra_api.intel.orchestrator import analyze_intel
from quontra_api.intel.tools import ToolBox
from tests.conftest import FakeAdapter, make_candles


@pytest.fixture
def engine():
    return BacktestEngine(FakeAdapter())


@pytest.fixture
def toolbox(engine):
    return ToolBox(FakeAdapter(), engine)


def test_regime_classification():
    up = {
        "1h": {
            "available": True,
            "last": 110.0,
            "ema20": 108.0,
            "ema50": 100.0,
            "ema20_slope_pct": 0.5,
            "atr_pct": 1.2,
            "bb_width_pct": 3.0,
        }
    }
    assert ToolBox.classify_regime(up, "1h") == "trend_up"
    down = {
        "1h": {
            "available": True,
            "last": 90.0,
            "ema20": 92.0,
            "ema50": 100.0,
            "ema20_slope_pct": -0.5,
            "atr_pct": 1.2,
            "bb_width_pct": 3.0,
        }
    }
    assert ToolBox.classify_regime(down, "1h") == "trend_down"
    wild = {
        "1h": {
            "available": True,
            "last": 100.0,
            "ema20": 100.0,
            "ema50": 100.0,
            "ema20_slope_pct": 0.0,
            "atr_pct": 4.0,
            "bb_width_pct": 12.0,
        }
    }
    assert ToolBox.classify_regime(wild, "1h").endswith("high_vol")
    assert ToolBox.classify_regime({"1h": {"available": False}}, "1h") == "unknown"


def test_structure_levels():
    candles = make_candles(300, trend=0.3, seed=11)
    levels = ToolBox.levels(candles)
    assert set(levels) == {"support", "resistance", "as_of"}
    for side in ("support", "resistance"):
        for lvl in levels[side]:
            assert lvl["price"] > 0
            assert lvl["touches"] >= 1


def test_liquidity_shape():
    candles = make_candles(300, trend=0, volatility=0.8, seed=5)
    liq = ToolBox.liquidity(candles)
    assert isinstance(liq["equal_highs"], list)
    assert isinstance(liq["equal_lows"], list)
    assert isinstance(liq["swept_highs"], bool)


def test_risk_math():
    r = ToolBox.risk(100.0, 95.0, [110.0, 120.0])
    assert r["valid"] is True
    assert r["rr"] == [2.0, 4.0]
    assert r["position_size"] == pytest.approx(20.0)  # 100 risk / 5 per unit
    bad = ToolBox.risk(100.0, 100.0, [110.0])
    assert bad["valid"] is False


def test_candidate_strategies_are_real():
    picks = ToolBox.candidate_strategies("trend_up")
    from quontra_api.strategies import list_strategies

    available = {s["key"] for s in list_strategies()}
    assert picks
    assert all(p in available for p in picks)


def test_guard_limits_and_audit():
    g = ExecutionGuard(Limits(max_order_notional=1000, max_open_positions=2))
    order = {"market": "crypto", "symbol": "BTC", "side": "buy", "quantity": 0.01, "notional": 500}
    ok, why = g.check(order, open_positions=0)
    assert ok, why
    entry = g.record(order, ok, why)
    assert entry["allowed"] is True
    # duplicate within window
    ok2, why2 = g.check(order, open_positions=0)
    assert not ok2 and "duplicate" in why2
    big = {**order, "quantity": 1, "notional": 5000}
    ok3, why3 = g.check(big, open_positions=0)
    assert not ok3 and "exceeds limit" in why3
    ok4, why4 = g.check({**order, "quantity": 2}, open_positions=2)
    assert not ok4 and "max open positions" in why4
    ok5, why5 = g.check({**order, "quantity": 3}, day_pnl_pct=-3.5)
    assert not ok5 and "daily loss" in why5
    # real execution is never authorised
    ok6, why6 = g.check({**order, "quantity": 4, "paper": False})
    assert not ok6 and "real execution" in why6
    g.kill_switch = True
    ok7, why7 = g.check({**order, "quantity": 5})
    assert not ok7 and "emergency" in why7


def test_outcome_evaluation():
    dec = {"action": "BUY", "entry_zone": [100.0, 100.0], "stop_loss": 95.0, "targets": [110.0]}
    assert evaluate_outcome(dec, 111.0)["status"] == "target_hit"
    assert evaluate_outcome(dec, 94.0)["status"] == "invalidated"
    assert evaluate_outcome(dec, 102.0)["status"] == "open"
    short = {"action": "SELL", "entry_zone": [100.0, 100.0], "stop_loss": 105.0, "targets": [90.0]}
    assert evaluate_outcome(short, 89.0)["status"] == "target_hit"
    assert evaluate_outcome(short, 106.0)["status"] == "invalidated"
    assert evaluate_outcome({"action": "HOLD"}, 100.0)["status"] == "no_thesis"


def test_accuracy_stats():
    outcomes = [
        {"status": "target_hit", "pnl_pct": 4.0},
        {"status": "invalidated", "pnl_pct": -1.5},
        {"status": "open", "pnl_pct": 0.5},
        {"status": "target_hit", "pnl_pct": 2.0},
    ]
    s = accuracy_stats(outcomes)
    assert s["decided"] == 3
    assert s["wins"] == 2
    assert s["win_rate"] == pytest.approx(2 / 3, abs=1e-4)
    assert s["open"] == 1
    assert accuracy_stats([])["win_rate"] == 0.0


def test_orchestrator_produces_full_decision():
    engine = BacktestEngine(FakeAdapter())
    out = asyncio.run(
        analyze_intel(FakeAdapter(), engine, "crypto", "TEST:AAA", "1h", "find a swing setup")
    )
    d = out["decision"]
    for key in (
        "action",
        "market",
        "instrument",
        "timeframe",
        "regime",
        "entry_zone",
        "stop_loss",
        "targets",
        "risk_reward",
        "confidence",
        "confidence_method",
        "evidence_for",
        "evidence_against",
        "rationale",
        "invalidation",
        "source",
        "goal",
    ):
        assert key in d, f"missing {key}"
    assert d["action"] in ("BUY", "SELL", "HOLD")
    assert 0 <= d["confidence"] <= 100
    assert d["goal"] == "find a swing setup"
    assert d["source"] == "deterministic"  # no AI key in tests
    assert d["invalidation"]
    if d["action"] == "HOLD":
        assert d["entry_zone"] is None
    else:
        assert d["stop_loss"] is not None and d["targets"]
    # every agent contributed a message
    agents = {m["agent"] for m in out["messages"]}
    assert {"market-intelligence", "strategy-research", "technical-analysis"} <= agents
    assert {"risk-analysis", "decision-critic"} <= agents


def test_analyze_intel_route_validation():
    from fastapi.testclient import TestClient

    from main import app

    with TestClient(app) as c:
        r = c.post(
            "/api/intel/analyze",
            json={"market": "nope", "symbol": "BTC", "timeframe": "1h"},
        )
        assert r.status_code == 400
