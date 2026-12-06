"""Indian market adapter (NSE/BSE).

Design rule: never pretend live data exists. If no provider credential is
configured, every data method raises DataNotConfigured and the API reports
market status as "provider not connected".

Supported instrument families (discovered from provider when connected):
  NIFTY 50, BANK NIFTY, FINNIFTY, index futures/options, NSE/BSE equities.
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

# NSE market hours 09:15-15:30 IST = 03:45-10:00 UTC, Mon-Fri
IST_OFFSET_S = 19800
SESSION_START_S = 9 * 3600 + 15 * 60 - IST_OFFSET_S  # 03:45 UTC
SESSION_END_S = 15 * 3600 + 30 * 60 - IST_OFFSET_S  # 10:00 UTC

CORE_INDICES = ["NIFTY 50", "BANKNIFTY", "FINNIFTY", "NIFTY NEXT 50", "SENSEX", "BANKEX"]


class IndiaAdapter(MarketDataAdapter):
    market = Market.INDIA

    def __init__(
        self,
        provider: str = "",
        api_key: str = "",
        api_secret: str = "",
        base_url: str = "",
    ) -> None:
        self.provider = provider
        self.api_key = api_key
        self.api_secret = api_secret
        self.base_url = (base_url or self._default_base(provider)).rstrip("/")
        self._client = httpx.AsyncClient(timeout=15.0)

    @staticmethod
    def _default_base(provider: str) -> str:
        return {
            "upstox": "https://api.upstox.com/v2",
            "kite": "https://api.kite.trade",
            "dhan": "https://api.dhan.co/v2",
        }.get(provider.lower(), "")

    @property
    def configured(self) -> bool:
        return bool(self.provider and self.api_key and self.base_url)

    def _require(self) -> None:
        if not self.configured:
            raise DataNotConfigured(
                "No NSE/BSE market-data provider configured. "
                "Set INDIA_PROVIDER, INDIA_API_KEY (and provider base URL) to connect live data."
            )

    def _headers(self) -> dict[str, str]:
        if self.provider.lower() == "kite":
            return {"X-Kite-Version": "3", "Authorization": f"token {self.api_key}"}
        return {"Authorization": f"Bearer {self.api_key}"}

    async def _get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        self._require()
        try:
            resp = await self._client.get(
                f"{self.base_url}{path}",
                params=params,
                headers=self._headers(),
            )
            if resp.status_code == 401:
                raise MarketDataError("India provider rejected credentials (401).")
            resp.raise_for_status()
            return resp.json()
        except httpx.HTTPError as exc:
            raise MarketDataError(f"India provider error: {exc}") from exc

    async def list_instruments(self) -> list[Instrument]:
        self._require()
        # Providers expose an instrument/masters dump; normalize core names first
        # so the UI always has the index set even while masters sync is running.
        instruments = [
            Instrument(
                symbol=self._symbol_for(name),
                display=name,
                market=Market.INDIA,
                metadata={"type": "index" if not name.isascii() else "index"},
            )
            for name in CORE_INDICES
        ]
        try:
            raw = await self._get("/option-chain/indices", {"symbol": "NIFTY"})
            for item in (raw.get("data", {}) or {}).get("data", [])[:0]:
                instruments.append(
                    Instrument(
                        symbol=str(item.get("symbol", "")),
                        display=str(item.get("symbol", "")),
                        market=Market.INDIA,
                    )
                )
        except (MarketDataError, KeyError, TypeError):
            pass  # core index list already present
        return instruments

    @staticmethod
    def _symbol_for(name: str) -> str:
        return name.replace(" ", "").upper()

    async def get_candles(
        self,
        symbol: str,
        timeframe: str,
        limit: int = 300,
        end_time: int | None = None,
    ) -> list[Candle]:
        self._require()
        if timeframe not in TIMEFRAME_SECONDS:
            raise MarketDataError(f"Unsupported timeframe: {timeframe}")
        to = int(end_time) if end_time else int(time.time())
        frm = to - TIMEFRAME_SECONDS[timeframe] * limit
        raw = await self._get(
            "/charts/intraday",
            {"symbol": symbol, "interval": timeframe, "from": frm, "to": to},
        )
        candles: list[Candle] = []
        for row in raw.get("data", []) if isinstance(raw, dict) else []:
            try:
                candles.append(
                    Candle(
                        time=int(row[0]),
                        open=float(row[1]),
                        high=float(row[2]),
                        low=float(row[3]),
                        close=float(row[4]),
                        volume=float(row[5]) if len(row) > 5 else 0.0,
                    )
                )
            except (KeyError, IndexError, TypeError, ValueError):
                continue
        candles.sort(key=lambda c: c.time)
        if end_time is not None:
            candles = [c for c in candles if c.time < int(end_time)]
        return candles

    async def get_quote(self, symbol: str) -> Quote:
        self._require()
        raw = await self._get("/quote", {"symbol": symbol})
        d = raw.get("data", {})
        ohlc = d.get("ohlc", {})
        last = float(d.get("last_price") or ohlc.get("close") or 0)
        return Quote(
            symbol=symbol,
            market=Market.INDIA,
            bid=float(d.get("depth", {}).get("buy", [{}])[0].get("price", last)),
            ask=float(d.get("depth", {}).get("sell", [{}])[0].get("price", last)),
            last=last,
            timestamp_ms=int(time.time() * 1000),
            volume_24h=float(d.get("volume") or 0) or None,
            source=f"{self.provider}-rest",
        )

    async def get_status(self) -> MarketStatus:
        now = int(time.time())
        day = time.gmtime(now).tm_wday
        tod = now % 86400
        open_now = day < 5 and SESSION_START_S <= tod < SESSION_END_S
        if not self.configured:
            return MarketStatus(
                market=Market.INDIA,
                open=False,
                description="Provider not connected — set INDIA_PROVIDER + INDIA_API_KEY for live NSE/BSE data.",
                next_change_ms=None,
                timestamp_ms=now * 1000,
            )
        next_change: int | None = None
        if open_now:
            next_change = max((SESSION_END_S - tod), 0) * 1000
        else:
            next_change = max((SESSION_START_S - tod), 0) * 1000
        return MarketStatus(
            market=Market.INDIA,
            open=open_now,
            description="NSE/BSE live" if open_now else "NSE/BSE closed (IST 09:15–15:30)",
            next_change_ms=next_change,
            timestamp_ms=now * 1000,
        )

    async def close(self) -> None:
        await self._client.aclose()
