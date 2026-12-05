"""Strategy registry: loads every strategy module and exposes lookups."""

from __future__ import annotations

from typing import Any, Callable

from .base import (
    BUY,
    SELL,
    REGISTRY,
    StrategyContext,
    StrategyResult,
    StrategySpec,
    register,
)

HOLD = "HOLD"
NO_TRADE = "NO TRADE"
from . import custom as _custom
from . import indicators_strat as _indicators
from . import price_action as _price_action
from . import smc as _smc
from . import specialized as _specialized

STRATEGY_MODULES = (_price_action, _smc, _indicators, _specialized, _custom)

CATEGORIES = [
    "Price Action",
    "Smart Money Concepts",
    "Specialized",
    "Indicator-Based Strategies",
    "Custom Strategy",
]

# Cross-market validation (2026-12-06): every strategy x 5 markets
# (BTC/ETH/SOL 1h, NIFTY50 1D, EUR/USD 1h), 2000 bars each, realistic costs
# (5bps commission / 2bps slippage / 1bps spread). Recommended = net > 0 and
# profit factor >= 1.2 in at least 3 of the 5 markets.
RECOMMENDED = {"swing", "breaker", "sd", "sma", "swing2"}


def list_strategies() -> list[dict[str, Any]]:
    return [
        {
            "key": s.key,
            "name": s.name,
            "category": s.category,
            "description": s.description,
            "timeframes": s.timeframes,
            "default_params": s.default_params,
            "recommended": s.key in RECOMMENDED,
        }
        for s in sorted(REGISTRY.values(), key=lambda x: (x.category, x.name))
    ]


def get_strategy(key: str) -> StrategySpec | None:
    return REGISTRY.get(key)


def run_strategy(key: str, ctx: StrategyContext) -> StrategyResult:
    spec = REGISTRY.get(key)
    if spec is None:
        return StrategyResult.no_trade(f"Unknown strategy: {key}")
    try:
        return spec.run(ctx)
    except Exception as exc:  # engine must never crash on one bad series
        return StrategyResult.no_trade(
            f"Strategy engine error: {type(exc).__name__}: {exc}",
            failed=["internal error — review market data and parameters"],
        )


__all__ = [
    "BUY",
    "SELL",
    "HOLD",
    "NO_TRADE",
    "REGISTRY",
    "StrategyContext",
    "StrategyResult",
    "StrategySpec",
    "register",
    "list_strategies",
    "get_strategy",
    "run_strategy",
    "CATEGORIES",
    "RECOMMENDED",
]
