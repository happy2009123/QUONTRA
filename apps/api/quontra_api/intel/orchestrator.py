"""Autonomous analysis orchestrator.

Accepts a high-level goal ("is this a good long here?", "scan for a scalp"),
lets the agents decide what to investigate (bounded rounds), and returns a
fully specified decision with evidence for and against, calibration notes and
invalidation conditions. Insufficient evidence always degrades to HOLD.
"""

from __future__ import annotations

from typing import Any

from ..backtest import BacktestEngine
from ..marketdata import MarketDataService
from .agents import (
    ContinuousMonitoringAgent,
    DecisionCriticAgent,
    MarketIntelligenceAgent,
    RiskAnalysisAgent,
    StrategyResearchAgent,
    TechnicalAnalysisAgent,
)
from .schema import Decision
from .tools import ToolBox

TIMEFRAME_ORDER = ["15m", "1h", "4h", "1D"]
MAX_AGENT_ROUNDS = 2


def _hold(ctx: dict[str, Any], why: str) -> dict[str, Any]:
    decision = Decision(
        action="HOLD",
        market=ctx["market"],
        instrument=ctx["symbol"],
        timeframe=ctx["timeframe"],
        regime=ctx.get("regime", "unknown"),
        entry_zone=None,
        stop_loss=None,
        targets=[],
        risk_reward=None,
        confidence=5,
        confidence_method="insufficient evidence → HOLD floor",
        evidence_for=[],
        evidence_against=[{"claim": why, "source": "orchestrator", "value": None}],
        rationale=f"HOLD: {why}",
        invalidation=["re-run once market data is available"],
        alternatives=[],
        source="deterministic",
        goal=ctx.get("goal", ""),
    )
    return {
        "decision": decision.to_dict(),
        "messages": [m.to_dict() for m in ctx.get("messages", [])],
        "regime": ctx.get("regime", "unknown"),
        "timeframes": list(ctx.get("snap", {})),
    }


async def analyze_intel(
    md: MarketDataService,
    backtester: BacktestEngine,
    market: str,
    symbol: str,
    timeframe: str,
    goal: str = "",
) -> dict[str, Any]:
    tools = ToolBox(md, backtester)
    ctx: dict[str, Any] = {
        "market": market,
        "symbol": symbol,
        "timeframe": timeframe,
        "goal": goal,
        "tools": tools,
        "messages": [],
        "source": "deterministic",
    }

    core: list[str] = [timeframe]
    for tf in TIMEFRAME_ORDER:
        if tf not in core and len(core) < 4:
            core.append(tf)
    core = sorted(core, key=TIMEFRAME_ORDER.index)

    ctx["snap"] = await tools.snapshot(market, symbol, core)
    ctx["regime"] = ToolBox.classify_regime(ctx["snap"], timeframe)

    base_tf = timeframe if ctx["snap"].get(timeframe, {}).get("available") else next(
        (tf for tf, v in ctx["snap"].items() if v.get("available")), None
    )
    if base_tf is None:
        return _hold(ctx, "no market data available for any timeframe")
    try:
        ctx["candles"] = await tools.candles(market, symbol, base_tf, limit=200)
    except Exception as exc:
        return _hold(ctx, f"candle fetch failed: {exc}")

    agents = [
        MarketIntelligenceAgent(),
        StrategyResearchAgent(),
        TechnicalAnalysisAgent(),
        RiskAnalysisAgent(),
        DecisionCriticAgent(),
        ContinuousMonitoringAgent(),
    ]
    for agent in agents:
        for _round in range(MAX_AGENT_ROUNDS):
            msg = await agent.run(ctx)
            if msg is not None:
                ctx["messages"].append(msg)
            if not (msg and msg.requested):
                break
            tf = msg.requested
            if tf in ctx["snap"]:
                break
            ctx["snap"].update(await tools.snapshot(market, symbol, [tf]))

    decision: Decision | None = ctx.get("decision")
    if decision is None:
        return _hold(ctx, "no agent produced a decision")
    return {
        "decision": decision.to_dict(),
        "messages": [m.to_dict() for m in ctx["messages"]],
        "regime": ctx["regime"],
        "timeframes": list(ctx["snap"]),
    }
