"""Structured types for the autonomous intelligence loop.

Contract:
  * agents exchange AgentMessage objects (structured, evidence-referenced);
  * the final Decision carries every field the product surface needs,
    including contradicting evidence and invalidation conditions;
  * if evidence is insufficient the action is HOLD with a stated rationale.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any, Literal

Action = Literal["BUY", "SELL", "HOLD"]


@dataclass
class Evidence:
    claim: str
    source: str
    value: Any = None
    as_of: int = field(default_factory=lambda: int(time.time()))

    def to_dict(self) -> dict[str, Any]:
        return {
            "claim": self.claim,
            "source": self.source,
            "value": self.value,
            "as_of": self.as_of,
        }


@dataclass
class AgentMessage:
    agent: str
    role: Literal["observation", "hypothesis", "challenge", "decision", "request"]
    summary: str
    evidence: list[Evidence] = field(default_factory=list)
    requested: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "agent": self.agent,
            "role": self.role,
            "summary": self.summary,
            "evidence": [e.to_dict() for e in self.evidence],
            "requested": self.requested,
        }


@dataclass
class Hypothesis:
    side: Literal["long", "short", "flat"]
    entry: float
    stop: float
    targets: list[float]
    rationale: str
    score: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "side": self.side,
            "entry": round(self.entry, 6),
            "stop": round(self.stop, 6),
            "targets": [round(t, 6) for t in self.targets],
            "rationale": self.rationale,
            "score": round(self.score, 4),
        }


@dataclass
class Decision:
    action: Action
    market: str
    instrument: str
    timeframe: str
    regime: str
    entry_zone: list[float] | None
    stop_loss: float | None
    targets: list[float]
    risk_reward: float | None
    confidence: int
    confidence_method: str
    evidence_for: list[dict[str, Any]]
    evidence_against: list[dict[str, Any]]
    rationale: str
    invalidation: list[str]
    alternatives: list[str] = field(default_factory=list)
    source: str = "deterministic"
    goal: str = ""
    monitor: dict[str, Any] | None = None
    generated_at: int = field(default_factory=lambda: int(time.time()))

    def to_dict(self) -> dict[str, Any]:
        return {
            "action": self.action,
            "market": self.market,
            "instrument": self.instrument,
            "timeframe": self.timeframe,
            "regime": self.regime,
            "entry_zone": self.entry_zone,
            "stop_loss": self.stop_loss,
            "targets": self.targets,
            "risk_reward": self.risk_reward,
            "confidence": self.confidence,
            "confidence_method": self.confidence_method,
            "evidence_for": self.evidence_for,
            "evidence_against": self.evidence_against,
            "rationale": self.rationale,
            "invalidation": self.invalidation,
            "alternatives": self.alternatives,
            "source": self.source,
            "goal": self.goal,
            "monitor": self.monitor,
            "generated_at": self.generated_at,
        }
