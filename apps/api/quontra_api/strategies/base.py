"""Strategy engine base types and shared helpers."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable

from ..marketdata.base import Candle

BUY = "BUY"
SELL = "SELL"
HOLD = "HOLD"
NO_TRADE = "NO TRADE"


@dataclass
class StrategyContext:
    candles: list[Candle]
    timeframe: str
    symbol: str
    market: str
    htf_candles: dict[str, list[Candle]] = field(default_factory=dict)
    params: dict[str, Any] = field(default_factory=dict)
    existing_position: str | None = None  # "long" | "short" | None
    last_price: float | None = None

    @property
    def price(self) -> float:
        return self.last_price if self.last_price is not None else self.candles[-1].close


@dataclass
class StrategyResult:
    direction: str
    entry: float | None = None
    stop_loss: float | None = None
    targets: list[float] = field(default_factory=list)
    risk_reward: float | None = None
    confidence: int = 0
    explanation: str = ""
    invalidation: str = ""
    conditions_met: list[str] = field(default_factory=list)
    conditions_failed: list[str] = field(default_factory=list)
    setup_exists: bool = False  # distinguishes HOLD (manage position) vs NO TRADE

    @staticmethod
    def no_trade(reason: str, failed: list[str] | None = None) -> "StrategyResult":
        # every NO TRADE must expose at least one concrete failed condition
        return StrategyResult(
            direction=NO_TRADE,
            explanation=reason,
            invalidation="No entry conditions satisfied; wait for a new setup.",
            conditions_failed=failed or [reason],
            confidence=0,
            setup_exists=False,
        )


@dataclass
class StrategySpec:
    key: str
    name: str
    category: str
    description: str
    timeframes: list[str]
    run: Callable[[StrategyContext], StrategyResult]
    default_params: dict[str, Any] = field(default_factory=dict)


REGISTRY: dict[str, StrategySpec] = {}


def register(spec: StrategySpec) -> StrategySpec:
    REGISTRY[spec.key] = spec
    return spec


# --------------------------------------------------------------- helpers
def risk_reward(
    direction: str, entry: float, stop: float, target: float
) -> float | None:
    risk = abs(entry - stop)
    if risk <= 0:
        return None
    if direction == BUY:
        reward = target - entry
    else:
        reward = entry - target
    if reward <= 0:
        return None
    return round(reward / risk, 2)


def build_targets(
    direction: str, entry: float, stop: float, rr_levels: list[float]
) -> list[float]:
    risk = abs(entry - stop)
    if risk <= 0:
        return []
    if direction == BUY:
        return [round(entry + risk * r, 8) for r in rr_levels]
    return [round(entry - risk * r, 8) for r in rr_levels]


def score_confidence(
    met: list[str], failed: list[str], weight: float = 100.0
) -> int:
    total = len(met) + len(failed)
    if total == 0:
        return 0
    return max(0, min(100, round(weight * len(met) / total)))


def highest_high(candles: list[Candle], period: int) -> float:
    return max(c.high for c in candles[-period:])


def lowest_low(candles: list[Candle], period: int) -> float:
    return min(c.low for c in candles[-period:])


def is_bullish(c: Candle) -> bool:
    return c.close > c.open


def is_bearish(c: Candle) -> bool:
    return c.close < c.open


def candle_body(c: Candle) -> float:
    return abs(c.close - c.open)


def candle_range(c: Candle) -> float:
    return c.high - c.low


def fmt(v: float) -> str:
    if v == 0:
        return "0"
    if abs(v) >= 1000:
        return f"{v:.2f}"
    if abs(v) >= 1:
        return f"{v:.4f}"
    return f"{v:.6f}"


def update_result_levels(
    direction: str, entry: float, stop: float, rr_levels: list[float]
) -> tuple[list[float], float | None]:
    targets = build_targets(direction, entry, stop, rr_levels)
    rr = risk_reward(direction, entry, stop, targets[0]) if targets else None
    return targets, rr
