"""Market-data service: adapter registry, data validation and freshness checks."""

from __future__ import annotations

import time

from ..config import get_settings
from .base import (
    TIMEFRAME_SECONDS,
    Candle,
    DataNotConfigured,
    Instrument,
    Market,
    MarketDataError,
    MarketDataAdapter,
    MarketStatus,
    Quote,
)
from .forex import ForexAdapter
from .hyperliquid import HyperliquidAdapter
from .india import IndiaAdapter

__all__ = [
    "TIMEFRAME_SECONDS",
    "Candle",
    "DataNotConfigured",
    "Instrument",
    "Market",
    "MarketDataError",
    "MarketDataAdapter",
    "MarketStatus",
    "Quote",
    "MarketDataService",
]


class MarketDataService:
    def __init__(self) -> None:
        s = get_settings()
        self.adapters: dict[Market, MarketDataAdapter] = {
            Market.CRYPTO: HyperliquidAdapter(
                rest_url=s.hyperliquid_api_url,
                ws_url=s.hyperliquid_ws_url,
                stale_ms=s.max_stale_ms,
            ),
            Market.INDIA: IndiaAdapter(
                provider=s.india_provider, api_key=s.india_api_key
            ),
            Market.FOREX: ForexAdapter(provider=s.forex_provider, api_key=s.forex_api_key),
        }

    def adapter(self, market: Market | str) -> MarketDataAdapter:
        key = market if isinstance(market, Market) else Market(market)
        return self.adapters[key]

    async def instruments(self, market: Market | str) -> list[Instrument]:
        return await self.adapter(market).list_instruments()

    async def candles(
        self, market: Market | str, symbol: str, timeframe: str, limit: int = 300
    ) -> list[Candle]:
        candles = await self.adapter(market).get_candles(symbol, timeframe, limit)
        validate_candles(candles, timeframe)
        return candles

    async def quote(self, market: Market | str, symbol: str) -> Quote:
        quote = await self.adapter(market).get_quote(symbol)
        if quote.timestamp_ms <= 0 or quote.last <= 0:
            raise MarketDataError("Provider returned invalid quote")
        return quote

    async def status(self, market: Market | str) -> MarketStatus:
        return await self.adapter(market).get_status()

    async def close(self) -> None:
        for adapter in self.adapters.values():
            await adapter.close()


def validate_candles(candles: list[Candle], timeframe: str) -> None:
    """Reject stale/incomplete candle series before it can reach the engine.

    Raises MarketDataError when data cannot be trusted for signal generation.
    """
    if not candles:
        raise MarketDataError("No candles returned")
    seconds = TIMEFRAME_SECONDS.get(timeframe)
    if seconds is None:
        raise MarketDataError(f"Unsupported timeframe: {timeframe}")
    # monotonic, no duplicates
    for i in range(1, len(candles)):
        if candles[i].time <= candles[i - 1].time:
            raise MarketDataError("Candles out of order or duplicated")
    # OHLC sanity
    for c in candles:
        if not (c.high >= max(c.open, c.close) and c.low <= min(c.open, c.close)):
            raise MarketDataError("Invalid OHLC relationship in candle data")
        if c.close <= 0 or c.high <= 0 or c.low <= 0:
            raise MarketDataError("Non-positive price in candle data")
    # freshness: the newest candle must not be more than 2 periods old
    newest_age = time.time() - candles[-1].time
    tolerance = seconds * 2 + 60
    if newest_age > tolerance:
        raise MarketDataError(
            f"Stale market data: last candle is {int(newest_age)}s old (limit {tolerance}s)"
        )
    # gaps check (warn-level data hole): allow weekend/session gaps for FX/INDIA
    now = time.time()
    expected = int(now // seconds) * seconds
    drift = now - candles[-1].time
    if drift > seconds * 3:
        raise MarketDataError("Candle series does not reach current time")
