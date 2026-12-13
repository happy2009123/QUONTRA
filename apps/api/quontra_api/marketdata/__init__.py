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
from .yahoo import YahooAdapter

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
        # "" or "yahoo" -> keyless Yahoo Finance feed; any other provider name
        # uses the credentialed provider adapter.
        india = (
            YahooAdapter(Market.INDIA)
            if s.india_provider.strip().lower() in ("", "yahoo")
            else IndiaAdapter(provider=s.india_provider, api_key=s.india_api_key)
        )
        forex = (
            YahooAdapter(Market.FOREX)
            if s.forex_provider.strip().lower() in ("", "yahoo")
            else ForexAdapter(provider=s.forex_provider, api_key=s.forex_api_key)
        )
        self.adapters: dict[Market, MarketDataAdapter] = {
            Market.CRYPTO: HyperliquidAdapter(
                rest_url=s.hyperliquid_api_url,
                ws_url=s.hyperliquid_ws_url,
                stale_ms=s.max_stale_ms,
            ),
            Market.INDIA: india,
            Market.FOREX: forex,
            Market.INDICES: YahooAdapter(Market.INDICES),
        }

    def adapter(self, market: Market | str) -> MarketDataAdapter:
        key = market if isinstance(market, Market) else Market(market)
        return self.adapters[key]

    async def instruments(self, market: Market | str) -> list[Instrument]:
        return await self.adapter(market).list_instruments()

    async def candles(
        self,
        market: Market | str,
        symbol: str,
        timeframe: str,
        limit: int = 300,
        end_time: int | None = None,
    ) -> list[Candle]:
        candles = await self.adapter(market).get_candles(
            symbol, timeframe, limit, end_time=end_time
        )
        # Historical pages intentionally end in the past — skip recency only.
        if end_time is not None:
            validate_candles(candles, timeframe, allow_stale=True)
            return candles
        try:
            validate_candles(candles, timeframe)
        except MarketDataError as exc:
            # Closed sessions legitimately end on an old candle — accept the
            # series when the market is not currently open (structure/OHLC
            # checks still ran inside validate_candles).
            msg = str(exc)
            stale_like = "Stale market data" in msg or "does not reach current time" in msg
            if not stale_like:
                raise
            try:
                st = await self.status(market)
            except MarketDataError:
                st = None
            # World indices span every session: a bar from a closed exchange
            # is normal even while other sessions are open — never reject it.
            if st is not None and st.open and Market(market) is not Market.INDICES:
                raise
            validate_candles(candles, timeframe, allow_stale=True)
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


def validate_candles(
    candles: list[Candle], timeframe: str, *, allow_stale: bool = False
) -> None:
    """Reject stale/incomplete candle series before it can reach the engine.

    Raises MarketDataError when data cannot be trusted for signal generation.
    allow_stale=True skips only the two recency checks (used for closed
    sessions) — ordering and OHLC sanity are always enforced.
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
    if allow_stale:
        return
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
