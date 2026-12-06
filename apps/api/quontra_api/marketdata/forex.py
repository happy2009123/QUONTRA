"""Forex market adapter.

Uses a provider REST API (Twelve Data / Polygon compatible shape) for FX quotes
and candles. Core pairs are always listed; live data requires FOREX_API_KEY.

Sessions: FX trades Sun 22:00 UTC → Fri 22:00 UTC with a daily rollover gap.
"""

from __future__ import annotations

import time
from typing import Any

import httpx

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

CORE_PAIRS = [
    "EUR/USD",
    "GBP/USD",
    "USD/JPY",
    "AUD/USD",
    "USD/CAD",
    "USD/CHF",
    "NZD/USD",
    "EUR/GBP",
    "EUR/JPY",
    "GBP/JPY",
    "AUD/JPY",
    "USD/SGD",
    "EUR/AUD",
    "GBP/AUD",
    "CHF/JPY",
]

PROVIDER_URLS = {
    "twelvedata": "https://api.twelvedata.com",
    "polygon": "https://api.polygon.io",
    "fxcm": "https://api.demo.fxcorporate.com",
}


class ForexAdapter(MarketDataAdapter):
    market = Market.FOREX

    def __init__(self, provider: str = "", api_key: str = "") -> None:
        self.provider = provider
        self.api_key = api_key
        self.base_url = PROVIDER_URLS.get(provider.lower(), "")
        self._client = httpx.AsyncClient(timeout=15.0)

    @property
    def configured(self) -> bool:
        return bool(self.provider and self.api_key and self.base_url)

    def _require(self) -> None:
        if not self.configured:
            raise DataNotConfigured(
                "No Forex provider configured. Set FOREX_PROVIDER and FOREX_API_KEY "
                "(e.g. twelvedata) for live FX quotes."
            )

    async def _get(self, path: str, params: dict[str, Any]) -> Any:
        self._require()
        params = {**params, "apikey": self.api_key}
        try:
            resp = await self._client.get(f"{self.base_url}{path}", params=params)
            resp.raise_for_status()
            data = resp.json()
        except httpx.HTTPError as exc:
            raise MarketDataError(f"Forex provider error: {exc}") from exc
        if isinstance(data, dict) and data.get("status") == "error":
            raise MarketDataError(str(data.get("message", "provider error")))
        return data

    async def list_instruments(self) -> list[Instrument]:
        instruments = [
            Instrument(symbol=p, display=p, market=Market.FOREX, metadata={"core": True})
            for p in CORE_PAIRS
        ]
        if not self.configured:
            return instruments
        try:
            data = await self._get(
                "/forex_pairs", {"output": "compact"} if self.provider == "twelvedata" else {}
            )
            for row in data.get("data", []) if isinstance(data, dict) else []:
                sym = str(row.get("symbol", ""))
                if "/" in sym and all(len(p) == 3 for p in sym.split("/")):
                    instruments.append(
                        Instrument(symbol=sym, display=sym, market=Market.FOREX)
                    )
        except MarketDataError:
            pass
        return instruments

    async def get_candles(
        self,
        symbol: str,
        timeframe: str,
        limit: int = 300,
        end_time: int | None = None,
    ) -> list[Candle]:
        if timeframe not in TIMEFRAME_SECONDS:
            raise MarketDataError(f"Unsupported timeframe: {timeframe}")
        interval_map = {
            "1m": "1min",
            "3m": "5min",
            "5m": "5min",
            "15m": "15min",
            "30m": "30min",
            "1h": "1h",
            "2h": "1h",
            "4h": "1h",
            "1D": "1day",
            "1W": "1week",
        }
        outputsize = min(max(limit, 5), 5000)
        params: dict[str, Any] = {
            "symbol": symbol.replace("/", ""),
            "interval": interval_map[timeframe],
            "outputsize": outputsize,
            "timezone": "UTC",
        }
        if end_time is not None and self.provider == "twelvedata":
            # Twelve Data accepts unix end_date for historical pages
            params["end_date"] = str(int(end_time))
        raw = await self._get("/time_series", params)
        candles: list[Candle] = []
        for row in raw.get("values", []) if isinstance(raw, dict) else []:
            try:
                t = int(
                    time.mktime(
                        time.strptime(row["datetime"], "%Y-%m-%d %H:%M:%S")
                    )
                    - time.timezone
                )
                candles.append(
                    Candle(
                        time=t,
                        open=float(row["open"]),
                        high=float(row["high"]),
                        low=float(row["low"]),
                        close=float(row["close"]),
                        volume=float(row.get("volume") or 0),
                    )
                )
            except (KeyError, TypeError, ValueError):
                continue
        candles.sort(key=lambda c: c.time)
        if end_time is not None:
            candles = [c for c in candles if c.time < int(end_time)]
            candles = candles[-limit:] if limit and len(candles) > limit else candles
        return candles

    async def get_quote(self, symbol: str) -> Quote:
        raw = await self._get(
            "/price", {"symbol": symbol.replace("/", "")}
        )
        if self.provider == "twelvedata":
            price = raw.get("price")
            if price is None:
                raise MarketDataError("Provider returned no price")
            px = float(price)
        else:
            results = raw.get("results", [{}])
            px = float(results[0].get("c", 0))
        now_ms = int(time.time() * 1000)
        return Quote(
            symbol=symbol,
            market=Market.FOREX,
            bid=px,
            ask=px,  # mid price unless provider supplies bid/ask separately
            last=px,
            timestamp_ms=now_ms,
            source=f"{self.provider}-rest",
        )

    async def get_status(self) -> MarketStatus:
        now = int(time.time())
        if not self.configured:
            return MarketStatus(
                market=Market.FOREX,
                open=False,
                description="Provider not connected — set FOREX_PROVIDER + FOREX_API_KEY for live FX data.",
                timestamp_ms=now * 1000,
            )
        # FX week: closes Fri 22:00 UTC, reopens Sun 22:00 UTC
        day = time.gmtime(now).tm_wday
        hour = time.gmtime(now).tm_hour
        if day == 6 and hour >= 22:
            open_now = True
        elif day == 5 and hour >= 22:
            open_now = False
        elif day >= 5:
            open_now = False
        else:
            open_now = True
        return MarketStatus(
            market=Market.FOREX,
            open=open_now,
            description="FX session open" if open_now else "FX weekend closed (reopens Sun 22:00 UTC)",
            timestamp_ms=now * 1000,
        )

    async def close(self) -> None:
        await self._client.aclose()
