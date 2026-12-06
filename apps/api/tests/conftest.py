"""Shared fixtures: deterministic synthetic candles and a fake adapter."""

from __future__ import annotations

import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest

from quontra_api.marketdata.base import (
    Candle,
    Market,
    MarketDataAdapter,
    MarketStatus,
    Quote,
    Instrument,
)


def make_candles(
    n: int = 300,
    start_price: float = 100.0,
    trend: float = 0.0,
    volatility: float = 1.0,
    seed: int = 7,
    fresh: bool = True,
) -> list[Candle]:
    """Deterministic candle series: trend + sine-based volatility.

    No randomness → tests are reproducible. `fresh=True` anchors the series to
    the current time so freshness validation passes.
    """
    import random
    import time as _time

    rng = random.Random(seed)
    candles: list[Candle] = []
    price = start_price
    t0 = int(_time.time()) - n * 60 if fresh else 1_700_000_000
    for i in range(n):
        drift = trend + math.sin(i / 12.0) * 0.6
        noise = rng.gauss(0, volatility)
        o = price
        c = price + drift + noise
        h = max(o, c) + abs(rng.gauss(0, volatility * 0.5))
        low = min(o, c) - abs(rng.gauss(0, volatility * 0.5))
        v = 1000 + rng.gauss(0, 200)
        candles.append(
            Candle(
                time=t0 + i * 60,
                open=round(o, 6),
                high=round(h, 6),
                low=round(max(low, 0.01), 6),
                close=round(c, 6),
                volume=round(max(v, 1), 4),
            )
        )
        price = c
    return candles


class FakeAdapter(MarketDataAdapter):
    """Offline adapter serving synthetic-but-consistent candles for tests."""

    market = Market.CRYPTO

    def __init__(self, candles: list[Candle] | None = None) -> None:
        self.candles_data = candles or make_candles()
        self.calls: list[str] = []

    async def list_instruments(self) -> list[Instrument]:
        self.calls.append("list_instruments")
        return [Instrument(symbol="TEST:AAA", display="TEST:AAA", market=self.market)]

    async def get_candles(
        self,
        symbol: str,
        timeframe: str,
        limit: int = 300,
        end_time: int | None = None,
    ) -> list[Candle]:
        self.calls.append(f"candles:{symbol}:{timeframe}")
        data = self.candles_data
        if end_time is not None:
            data = [c for c in data if c.time < int(end_time)]
        return data[-limit:]

    async def get_quote(self, symbol: str) -> Quote:
        self.calls.append(f"quote:{symbol}")
        last = self.candles_data[-1].close
        import time

        return Quote(
            symbol=symbol,
            market=self.market,
            bid=last - 0.01,
            ask=last + 0.01,
            last=last,
            timestamp_ms=int(time.time() * 1000),
            source="fake",
        )

    async def get_status(self) -> MarketStatus:
        import time

        return MarketStatus(
            market=self.market,
            open=True,
            description="fake adapter",
            timestamp_ms=int(time.time() * 1000),
        )

    # --- MarketDataService-compatible facade (engine/paper services call these)
    async def candles(
        self, market, symbol: str, timeframe: str, limit: int = 300, end_time: int | None = None
    ) -> list[Candle]:
        out = await self.get_candles(symbol, timeframe, limit, end_time=end_time)
        # same validation contract as the real service
        from quontra_api.marketdata import validate_candles

        validate_candles(out, timeframe, allow_stale=end_time is not None)
        return out

    async def quote(self, market, symbol: str) -> Quote:
        return await self.get_quote(symbol)

    async def status(self, market) -> MarketStatus:
        return await self.get_status()

    async def instruments(self, market) -> list[Instrument]:
        return await self.list_instruments()

    def adapter(self, market):
        return self


@pytest.fixture
def candles() -> list[Candle]:
    return make_candles()


@pytest.fixture
def fake_adapter() -> FakeAdapter:
    return FakeAdapter()
