"""Hyperliquid market-data adapter.

Docs: https://hyperliquid.gitbook.io/hyperliquid-docs
Repo: https://github.com/hyperliquid-dex

Uses:
  REST  POST /info  -> metaAndAssetCtxs (instruments), candleSnapshot (history)
  WS    wss://api.hyperliquid.xyz/ws -> allMids, l2Book, trades, activeAssetCtx (streaming)

Instruments are discovered dynamically from market metadata — never hardcoded.
XYZ namespace symbols (e.g. xyz:XYZ100) come from the exchange's own meta payload.
"""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any, Callable

import httpx
import websockets

from .base import (
    TIMEFRAME_SECONDS,
    Candle,
    Instrument,
    Market,
    MarketDataError,
    MarketDataAdapter,
    MarketStatus,
    Quote,
)

_HL_INTERVAL: dict[str, str] = {"1D": "1d", "1W": "1w"}


class HyperliquidAdapter(MarketDataAdapter):
    market = Market.CRYPTO

    def __init__(self, rest_url: str, ws_url: str, stale_ms: int = 60_000) -> None:
        self.rest_url = rest_url.rstrip("/")
        self.ws_url = ws_url
        self.stale_ms = stale_ms
        self._client = httpx.AsyncClient(timeout=15.0)
        self._instruments: list[Instrument] | None = None
        self._last_quote_ms: dict[str, int] = {}
        self._subscribers: dict[str, list[Callable[[Quote], None]]] = {}
        self._ws_task: asyncio.Task | None = None
        self._ws_connected = False
        self._last_ws_message_ms: int = 0
        self._yahoo: Any = None
        self._rest_failing = False

    # -------------------------------------------------- Yahoo spot fallback
    # Some hosting egress IPs receive500s from Hyperliquid's REST API
    # (observed from Railway). Charts/quotes then degrade to Yahoo spot
    # instead of failing; the primary path is retried on every call.
    def _yahoo_adapter(self) -> Any:
        if self._yahoo is None:
            from .yahoo import YahooAdapter

            self._yahoo = YahooAdapter(Market.CRYPTO)
        return self._yahoo

    @staticmethod
    def _fallback_symbol(symbol: str) -> str | None:
        raw = symbol.strip()
        if not raw or ":" in raw or "/" in raw:
            return None  # namespaced/xyz instruments have no Yahoo equivalent
        return raw

    # ------------------------------------------------------------------ REST
    async def _post(self, payload: dict[str, Any]) -> Any:
        try:
            resp = await self._client.post(f"{self.rest_url}/info", json=payload)
            resp.raise_for_status()
            self._rest_failing = False
            return resp.json()
        except httpx.HTTPError as exc:
            self._rest_failing = True
            raise MarketDataError(f"Hyperliquid REST error: {exc}") from exc

    async def list_instruments(self) -> list[Instrument]:
        if self._instruments is not None:
            return self._instruments
        try:
            return await self._load_instruments()
        except MarketDataError:
            # Hyperliquid unreachable (e.g. blocked hosting egress IP): no
            # hardcoded fallback list — return empty rather than crash.
            # The failure is not cached, so the next call retries.
            return []

    async def _load_instruments(self) -> list[Instrument]:
        # universe from perps metadata; includes xyz namespace instruments when present
        meta = await self._post({"type": "meta"})
        ctxs = await self._post({"type": "metaAndAssetCtxs"})
        raw_universe = meta.get("universe", [])
        asset_ctxs = ctxs[1] if isinstance(ctxs, list) and len(ctxs) > 1 else []
        instruments: list[Instrument] = []
        for i, asset in enumerate(raw_universe):
            name = str(asset.get("name", ""))
            if not name:
                continue
            ctx = asset_ctxs[i] if i < len(asset_ctxs) else {}
            instruments.append(
                Instrument(
                    symbol=name,
                    display=name,
                    market=Market.CRYPTO,
                    tick_size=float(asset.get("szDecimals", 0)) and None,
                    metadata={
                        "index": i,
                        "is_closed": asset.get("isDelisted", False),
                        "max_leverage": asset.get("maxLeverage"),
                        "mark_px": ctx.get("markPx"),
                        "day_volume": ctx.get("dayNtlVlm"),
                    },
                )
            )
        # spot universe
        try:
            spot = await self._post({"type": "spotMeta"})
            for asset in spot.get("tokens", []):
                name = str(asset.get("name", ""))
                if name:
                    instruments.append(
                        Instrument(
                            symbol=name,
                            display=name,
                            market=Market.CRYPTO,
                            metadata={"type": "spot", "index": asset.get("index")},
                        )
                    )
        except MarketDataError:
            pass
        self._instruments = instruments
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
        try:
            return await self._hl_candles(symbol, timeframe, limit, end_time)
        except MarketDataError:
            ysym = self._fallback_symbol(symbol)
            if ysym is None:
                raise
            try:
                candles = await self._yahoo_adapter().get_candles(
                    ysym, timeframe, limit, end_time=end_time
                )
            except MarketDataError as exc:
                raise MarketDataError(
                    f"Hyperliquid and Yahoo both failed for {symbol}: {exc}"
                ) from exc
            if not candles:
                raise MarketDataError(f"No Yahoo fallback candles for {symbol}")
            return candles

    async def _hl_candles(
        self,
        symbol: str,
        timeframe: str,
        limit: int = 300,
        end_time: int | None = None,
    ) -> list[Candle]:
        seconds = TIMEFRAME_SECONDS.get(timeframe)
        if seconds is None:
            raise MarketDataError(f"Unsupported timeframe: {timeframe}")
        hl_interval = _HL_INTERVAL.get(timeframe, timeframe)
        now = int(time.time() * 1000)
        interval_ms = seconds * 1000
        # one snapshot returns at most ~5000 candles — page backwards for deep
        # history (backtests request up to 20k bars)
        page_size = min(max(limit, 1), 5000)
        # end_time: historical page ending just before this unix second
        end_ms = int(end_time) * 1000 if end_time else now
        collected: dict[int, Candle] = {}
        max_pages = min((limit + page_size - 1) // page_size + 1, 5)
        for _ in range(max_pages):
            payload = {
                "type": "candleSnapshot",
                "req": {
                    "coin": symbol,
                    "interval": hl_interval,
                    "startTime": max(end_ms - interval_ms * page_size, 0),
                    "endTime": end_ms,
                },
            }
            raw = await self._post(payload)
            batch: list[Candle] = []
            for c in raw or []:
                try:
                    candle = Candle(
                        time=int(c["t"]) // 1000,
                        open=float(c["o"]),
                        high=float(c["h"]),
                        low=float(c["l"]),
                        close=float(c["c"]),
                        volume=float(c["v"]),
                    )
                except (KeyError, TypeError, ValueError):
                    continue  # skip malformed candles rather than emit fake data
                collected[candle.time] = candle
                batch.append(candle)
            if not batch or len(collected) >= limit:
                break
            oldest_ms = min(c.time for c in batch) * 1000
            next_end = oldest_ms - 1
            if next_end >= end_ms:
                break
            end_ms = next_end
            if len(batch) < page_size // 2:
                break  # provider returned a partial page: history exhausted
        candles = sorted(collected.values(), key=lambda c: c.time)
        if end_time is not None:
            candles = [c for c in candles if c.time < int(end_time)]
        return candles[-limit:] if len(candles) > limit else candles

    async def get_quote(self, symbol: str) -> Quote:
        try:
            return await self._hl_quote(symbol)
        except MarketDataError:
            ysym = self._fallback_symbol(symbol)
            if ysym is None:
                raise
            try:
                q = await self._yahoo_adapter().get_quote(ysym)
            except MarketDataError as exc:
                raise MarketDataError(
                    f"Hyperliquid and Yahoo both failed for {symbol}: {exc}"
                ) from exc
            now_ms = int(time.time() * 1000)
            self._last_quote_ms[symbol] = now_ms
            return Quote(
                symbol=symbol,
                market=Market.CRYPTO,
                bid=q.bid,
                ask=q.ask,
                last=q.last,
                timestamp_ms=q.timestamp_ms or now_ms,
                source="yahoo-fallback",
                stale=False,
            )

    async def _hl_quote(self, symbol: str) -> Quote:
        ctx = await self._post({"type": "allMids"})
        px = ctx.get(symbol)
        if px is None:
            book = await self._post({"type": "l2Book", "coin": symbol})
            levels = book.get("levels") or [[], []]
            bid = float(levels[0][0]["px"]) if levels[0] else 0.0
            ask = float(levels[1][0]["px"]) if levels[1] else 0.0
            last = (bid + ask) / 2 if bid and ask else 0.0
        else:
            last = float(px)
            bid = ask = last
        now_ms = int(time.time() * 1000)
        self._last_quote_ms[symbol] = now_ms
        return Quote(
            symbol=symbol,
            market=Market.CRYPTO,
            bid=bid,
            ask=ask,
            last=last,
            timestamp_ms=now_ms,
            source="hyperliquid-rest",
            stale=False,
        )

    async def get_status(self) -> MarketStatus:
        connected = self._ws_connected and (
            time.time() * 1000 - self._last_ws_message_ms < 30_000
            if self._last_ws_message_ms
            else False
        )
        desc = "Hyperliquid perps/spot — 24/7" + (
            " · WebSocket live" if connected else " · REST only"
        )
        if self._rest_failing:
            desc += " · Yahoo fallback"
        return MarketStatus(
            market=Market.CRYPTO,
            open=True,  # crypto trades 24/7
            description=desc,
            next_change_ms=None,
            timestamp_ms=int(time.time() * 1000),
        )

    # ------------------------------------------------------------------- WS
    def subscribe(self, symbol: str, callback: Callable[[Quote], None]) -> None:
        self._subscribers.setdefault(symbol, []).append(callback)
        if self._ws_task is None or self._ws_task.done():
            self._ws_task = asyncio.create_task(self._ws_loop())

    def unsubscribe(self, symbol: str, callback: Callable[[Quote], None]) -> None:
        subs = self._subscribers.get(symbol, [])
        if callback in subs:
            subs.remove(callback)

    async def _ws_loop(self) -> None:
        backoff = 1.0
        while self._subscribers:
            coins = list(self._subscribers.keys())
            try:
                async with websockets.connect(
                    self.ws_url, ping_interval=20, close_timeout=5
                ) as ws:
                    self._ws_connected = True
                    backoff = 1.0
                    for coin in coins:
                        await ws.send(
                            json.dumps({"method": "subscribe", "subscription": {"type": "allMids"}})
                        )
                        await ws.send(
                            json.dumps(
                                {
                                    "method": "subscribe",
                                    "subscription": {"type": "activeAssetCtx", "coin": coin},
                                }
                            )
                        )
                        await ws.send(
                            json.dumps(
                                {"method": "subscribe", "subscription": {"type": "l2Book", "coin": coin}}
                            )
                        )
                    async for message in ws:
                        self._last_ws_message_ms = int(time.time() * 1000)
                        self._handle_ws_message(message)
            except asyncio.CancelledError:
                break
            except Exception:
                self._ws_connected = False
                # WS unreachable (e.g. host egress IP blocked): push REST
                # quotes so subscribers still get updates via the fallback.
                await self._poll_once()
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 30.0)
        self._ws_connected = False

    async def _poll_once(self) -> None:
        """Deliver one round of quotes to subscribers while the WS is down.

        get_quote falls back to Yahoo spot when Hyperliquid's API is
        unreachable, so live prices keep updating (at reconnect cadence)
        even from hosting providers whose egress Hyperliquid blocks.
        """
        for coin in list(self._subscribers):
            subs = self._subscribers.get(coin) or []
            if not subs:
                continue
            try:
                quote = await self.get_quote(coin)
            except Exception:
                continue
            for cb in subs:
                try:
                    cb(quote)
                except Exception:
                    pass

    def _handle_ws_message(self, message: str | bytes) -> None:
        try:
            data = json.loads(message)
        except (json.JSONDecodeError, TypeError):
            return
        channel = data.get("channel", "")
        payload = data.get("data", {})
        coin = payload.get("coin") or (payload.get("subscription") or {}).get("coin")
        if not coin:
            return
        now_ms = int(time.time() * 1000)
        bid = ask = last = None
        if channel == "activeAssetCtx":
            ctx = payload.get("ctx") or {}
            mark = ctx.get("markPx")
            if mark:
                last = bid = ask = float(mark)
        elif channel == "allMids":
            mids = payload if isinstance(payload, dict) else {}
            if coin in mids:
                last = bid = ask = float(mids[coin])
        elif channel == "l2Book":
            levels = payload.get("levels") or [[], []]
            if levels[0]:
                bid = float(levels[0][0]["px"])
            if levels[1]:
                ask = float(levels[1][0]["px"])
            if bid and ask:
                last = (bid + ask) / 2
            elif bid:
                last = bid
            elif ask:
                last = ask
        if last is None or bid is None or ask is None:
            return
        self._last_quote_ms[coin] = now_ms
        quote = Quote(
            symbol=coin,
            market=Market.CRYPTO,
            bid=bid,
            ask=ask,
            last=last,
            timestamp_ms=now_ms,
            source="hyperliquid-ws",
            stale=False,
        )
        for cb in self._subscribers.get(coin, []):
            try:
                cb(quote)
            except Exception:
                pass

    def is_stale(self, symbol: str) -> bool:
        ts = self._last_quote_ms.get(symbol)
        if ts is None:
            return True
        return (time.time() * 1000 - ts) > self.stale_ms

    async def close(self) -> None:
        if self._ws_task:
            self._ws_task.cancel()
        await self._client.aclose()
