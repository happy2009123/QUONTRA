"""WebSocket manager: fan-out of live quotes to connected API clients,
reconnection handling for upstream provider sockets, and stale detection."""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from .marketdata import Market, MarketDataService, Quote


class ConnectionManager:
    def __init__(self, market_data: MarketDataService) -> None:
        self.md = market_data
        self.active: dict[str, set[WebSocket]] = {}  # symbol -> sockets
        self.last_quote: dict[str, Quote] = {}
        self._subscribed_upstream: set[str] = set()

    async def connect(self, ws: WebSocket, symbols: list[str], market: str | None = None) -> None:
        await ws.accept()
        for s in symbols:
            self.active.setdefault(s, set()).add(ws)
            await self._ensure_upstream(s, market)
            # send cached quote immediately if fresh
            q = self.last_quote.get(s)
            if q:
                await ws.send_text(
                    json.dumps({"type": "quote", "data": q.to_dict()})
                )

    def disconnect(self, ws: WebSocket, symbols: list[str] | None = None) -> None:
        if symbols is None:
            symbols = list(self.active.keys())
        for s in symbols:
            if s in self.active:
                self.active[s].discard(ws)
                if not self.active[s]:
                    del self.active[s]

    async def _ensure_upstream(self, symbol: str, market: str | None = None) -> None:
        if symbol in self._subscribed_upstream:
            return
        self._subscribed_upstream.add(symbol)
        try:
            m = Market(market) if market else Market.CRYPTO
        except ValueError:
            m = Market.CRYPTO
        adapter = self.md.adapter(m)
        if not hasattr(adapter, "subscribe"):
            return

        def on_quote(q: Quote) -> None:
            # called from adapter's WS task; schedule fan-out on the loop
            asyncio.get_event_loop().create_task(self._fanout(q))

        adapter.subscribe(symbol, on_quote)

    async def _fanout(self, quote: Quote) -> None:
        self.last_quote[quote.symbol] = quote
        payload = json.dumps({"type": "quote", "data": quote.to_dict()})
        dead: list[tuple[str, WebSocket]] = []
        for ws in list(self.active.get(quote.symbol, set())):
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append((quote.symbol, ws))
        for sym, ws in dead:
            self.disconnect(ws, [sym])

    async def push_heartbeat(self) -> None:
        """Periodic stale-data warning to all clients."""
        now = time.time() * 1000
        for symbol, sockets in list(self.active.items()):
            q = self.last_quote.get(symbol)
            if q is None:
                age_ms = None
            else:
                age_ms = now - q.timestamp_ms
            msg = json.dumps(
                {
                    "type": "heartbeat",
                    "symbol": symbol,
                    "last_quote_age_ms": age_ms,
                    # age unknown = no live upstream for this symbol (REST-only
                    # markets) — freshness there is governed by REST fetches.
                    "stale": age_ms is not None and age_ms > 30_000,
                }
            )
            for ws in list(sockets):
                try:
                    await ws.send_text(msg)
                except Exception:
                    self.disconnect(ws, [symbol])

    async def client_loop(self, ws: WebSocket) -> None:
        """Handles client messages: {"op":"subscribe","symbols":[...]} etc."""
        subscribed: list[str] = []
        try:
            while True:
                raw = await ws.receive_text()
                try:
                    msg = json.loads(raw)
                except json.JSONDecodeError:
                    await ws.send_text(json.dumps({"type": "error", "detail": "invalid json"}))
                    continue
                op = msg.get("op")
                if op == "subscribe":
                    symbols = [str(s) for s in msg.get("symbols", [])][:50]
                    market = msg.get("market")
                    await self.connect_symbols(
                        ws, symbols, market if isinstance(market, str) else None
                    )
                    subscribed = list(set(subscribed + symbols))
                elif op == "unsubscribe":
                    symbols = [str(s) for s in msg.get("symbols", [])]
                    self.disconnect(ws, symbols)
                    subscribed = [s for s in subscribed if s not in symbols]
                elif op == "ping":
                    await ws.send_text(json.dumps({"type": "pong", "t": time.time()}))
                else:
                    await ws.send_text(json.dumps({"type": "error", "detail": f"unknown op {op}"}))
        except WebSocketDisconnect:
            self.disconnect(ws, subscribed)
        except Exception:
            self.disconnect(ws, subscribed)

    async def connect_symbols(
        self, ws: WebSocket, symbols: list[str], market: str | None = None
    ) -> None:
        for s in symbols:
            self.active.setdefault(s, set()).add(ws)
            await self._ensure_upstream(s, market)
            q = self.last_quote.get(s)
            if q:
                await ws.send_text(json.dumps({"type": "quote", "data": q.to_dict()}))
