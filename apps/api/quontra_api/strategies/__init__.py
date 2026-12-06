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

# Per-symbol validated sets from the same sweep (net > 0 & PF >= 1.2 on THAT
# symbol, ranked by net). Signal-quality backtest on this selection vs the
# global set: precision 53.5% vs 40.4%, expectancy +26.8 vs +12.3 per trade,
# net +34.9k vs +16.3k across the 5 markets.
RECOMMENDED_BY_SYMBOL: dict[tuple[str, str], list[str]] = {
    ("crypto", "BTC"): ["displacement", "swing", "intraday", "atr", "breaker"],
    ("crypto", "ETH"): ["swing", "sma", "bb", "breaker", "ema"],
    ("crypto", "SOL"): ["swing", "premdisc", "intraday", "sr", "sma"],
    ("india", "NIFTY50"): ["swing", "breaker", "crt", "sma", "swing2"],
    ("forex", "EUR/USD"): ["brk", "sd"],
}


def market_recommended(market: str | None = None, symbol: str | None = None) -> list[str]:
    """Ordered strategy keys validated best for this market/symbol.

    Falls back to the union of that market's validated symbols, then to the
    cross-market recommended set. Never invents per-symbol claims: symbols we
    did not validate get their market's evidence or the global set.
    """
    if market and symbol:
        # instrument symbols arrive as "BASE/QUOTE" (BTC/USDT) while validated
        # keys store the base asset (BTC) — try exact first (EUR/USD forex key),
        # then the base part of the pair.
        for cand in (symbol, symbol.split("/")[0]):
            hit = RECOMMENDED_BY_SYMBOL.get((market, cand))
            if hit:
                return list(hit)
    if market:
        union: list[str] = []
        for (m, _s), keys in RECOMMENDED_BY_SYMBOL.items():
            if m == market:
                for k in keys:
                    if k not in union:
                        union.append(k)
        if union:
            return union
    return sorted(RECOMMENDED)


def list_strategies(market: str | None = None, symbol: str | None = None) -> list[dict[str, Any]]:
    mr = set(market_recommended(market, symbol))
    return [
        {
            "key": s.key,
            "name": s.name,
            "category": s.category,
            "description": s.description,
            "timeframes": s.timeframes,
            "default_params": s.default_params,
            "recommended": s.key in RECOMMENDED,
            "market_recommended": s.key in mr,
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
    "RECOMMENDED_BY_SYMBOL",
    "market_recommended",
]
