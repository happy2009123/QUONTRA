"""Normalized market-data types shared by every exchange adapter."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class Market(str, Enum):
    CRYPTO = "crypto"
    INDIA = "india"
    FOREX = "forex"
    INDICES = "indices"


@dataclass(frozen=True)
class Candle:
    time: int  # open time, unix seconds
    open: float
    high: float
    low: float
    close: float
    volume: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "time": self.time,
            "open": self.open,
            "high": self.high,
            "low": self.low,
            "close": self.close,
            "volume": self.volume,
        }


@dataclass
class Quote:
    symbol: str
    market: Market
    bid: float
    ask: float
    last: float
    timestamp_ms: int
    volume_24h: float | None = None
    source: str = ""
    stale: bool = False

    @property
    def spread(self) -> float:
        return self.ask - self.bid

    @property
    def spread_pct(self) -> float:
        mid = (self.ask + self.bid) / 2
        return (self.spread / mid * 100) if mid else 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "symbol": self.symbol,
            "market": self.market.value,
            "bid": self.bid,
            "ask": self.ask,
            "last": self.last,
            "spread": self.spread,
            "spread_pct": self.spread_pct,
            "timestamp": self.timestamp_ms,
            "volume_24h": self.volume_24h,
            "source": self.source,
            "stale": self.stale,
        }


@dataclass
class Instrument:
    symbol: str
    display: str
    market: Market
    tick_size: float | None = None
    contract_size: float | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "symbol": self.symbol,
            "display": self.display,
            "market": self.market.value,
            "tick_size": self.tick_size,
            "contract_size": self.contract_size,
            "metadata": self.metadata,
        }


@dataclass
class MarketStatus:
    market: Market
    open: bool
    description: str
    next_change_ms: int | None = None
    timestamp_ms: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "market": self.market.value,
            "open": self.open,
            "description": self.description,
            "next_change_ms": self.next_change_ms,
            "timestamp_ms": self.timestamp_ms,
        }


class MarketDataError(Exception):
    """Raised when a provider call fails or returns invalid data."""


class DataNotConfigured(MarketDataError):
    """Raised when a market requires a provider credential that is missing."""


# Supported timeframe -> seconds
TIMEFRAME_SECONDS: dict[str, int] = {
    "1m": 60,
    "3m": 180,
    "5m": 300,
    "15m": 900,
    "30m": 1800,
    "1h": 3600,
    "2h": 7200,
    "4h": 14400,
    "1D": 86400,
    "1W": 604800,
}


class MarketDataAdapter:
    """Interface every adapter implements."""

    market: Market

    async def list_instruments(self) -> list[Instrument]:
        raise NotImplementedError

    async def get_candles(
        self,
        symbol: str,
        timeframe: str,
        limit: int = 300,
        end_time: int | None = None,
    ) -> list[Candle]:
        raise NotImplementedError

    async def get_quote(self, symbol: str) -> Quote:
        raise NotImplementedError

    async def get_status(self) -> MarketStatus:
        raise NotImplementedError

    async def close(self) -> None:
        pass
