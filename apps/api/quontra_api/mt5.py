"""MetaTrader 5 broker bridge - SIGNAL-ONLY, read-only.

Reads market data (candles, quotes, symbol specs) from a locally installed,
already-authenticated MT5 terminal. There is deliberately no order
placement, position modification or trade closing in this module - QUONTRA
produces signals that the user executes manually in their own terminal.

The official MetaTrader5 package is Windows-only, so the import is optional:
on hosts without it (e.g. the Linux API deployment) every method degrades to
``bridge unavailable`` and the rest of QUONTRA is unaffected.

Security: broker passwords are never accepted, stored or logged. The bridge
attaches to the terminal's existing session, and an optional shared token
(MT5_BRIDGE_TOKEN) can gate API access to it.
"""

from __future__ import annotations

import asyncio
import os
import time
from typing import Any, Callable

from .marketdata import TIMEFRAME_SECONDS, Candle

try:
    import MetaTrader5 as mt5  # type: ignore
except Exception:  # pragma: no cover - platform dependent
    mt5 = None

MT5_TIMEFRAMES: dict[str, str] = {
    "1m": "TIMEFRAME_M1",
    "5m": "TIMEFRAME_M5",
    "15m": "TIMEFRAME_M15",
    "30m": "TIMEFRAME_M30",
    "1h": "TIMEFRAME_H1",
    "4h": "TIMEFRAME_H4",
    "1D": "TIMEFRAME_D1",
    "1W": "TIMEFRAME_W1",
}

BROKER_SUFFIXES = ("", ".raw", "m", "_i", ".a", ".pro", "#", ".cash", ".r")


def resolve_symbol(requested: str, available: list[str]) -> str | None:
    """Map a QUONTRA-style symbol (EURUSD) to the broker's (EURUSD.raw)."""
    if not requested:
        return None
    want = requested.strip().upper()
    by_upper = {s.upper(): s for s in available}
    if want in by_upper:
        return by_upper[want]
    for suffix in BROKER_SUFFIXES[1:]:
        hit = by_upper.get(want + suffix.upper())
        if hit:
            return hit
    for up, real in by_upper.items():
        if up.startswith(want) or want.startswith(up):
            return real
    return None


def normalize_rows(
    rows: list[dict[str, Any]], tf_seconds: int
) -> dict[str, Any]:
    """Validate/dedupe/sort raw broker rows into candles + quality stats.

    Rejects non-positive prices and impossible OHLC; clamps high/low around
    open/close (broker glitches); drops duplicate timestamps (last wins) and
    reports gaps so callers can refuse to trade on a broken feed.
    """
    dropped = 0
    by_time: dict[int, dict[str, Any]] = {}
    duplicates = 0
    for row in rows:
        try:
            t = int(row["time"])
            o = float(row["open"])
            h = float(row["high"])
            lo = float(row["low"])
            c = float(row["close"])
            v = float(row.get("tick_volume", row.get("volume", 0)) or 0)
        except (KeyError, TypeError, ValueError):
            dropped += 1
            continue
        if min(o, h, lo, c) <= 0:
            dropped += 1
            continue
        h = max(h, o, c)
        lo = min(lo, o, c)
        if t in by_time:
            duplicates += 1
        by_time[t] = {"time": t, "open": o, "high": h, "low": lo, "close": c, "volume": v}
    ordered = [by_time[t] for t in sorted(by_time)]
    missing = 0
    for prev, cur in zip(ordered, ordered[1:]):
        step = round((cur["time"] - prev["time"]) / tf_seconds) - 1
        if step > 0:
            missing += step
    candles = [
        Candle(
            time=r["time"],
            open=r["open"],
            high=r["high"],
            low=r["low"],
            close=r["close"],
            volume=r["volume"],
        )
        for r in ordered
    ]
    last_age = int(time.time()) - ordered[-1]["time"] if ordered else None
    return {
        "candles": candles,
        "duplicates": duplicates,
        "missing": missing,
        "dropped": dropped,
        "last_age_s": last_age,
        "fresh": last_age is not None and last_age <= tf_seconds * 2,
    }


class MT5Bridge:
    def __init__(self, terminal_path: str | None = None) -> None:
        self.terminal_path = terminal_path or os.environ.get("MT5_TERMINAL_PATH") or None
        self._lock = asyncio.Lock()
        self._initialized = False
        self._last_ok: int | None = None
        self._last_error: Any = None
        self._instruments_cache: tuple[float, list[dict[str, Any]]] | None = None

    @property
    def available(self) -> bool:
        return mt5 is not None

    def _ensure(self) -> bool:
        if mt5 is None:
            return False
        if self._initialized:
            return True
        kwargs: dict[str, Any] = {"timeout": 10_000}
        if self.terminal_path:
            kwargs["path"] = self.terminal_path
        try:
            self._initialized = bool(mt5.initialize(**kwargs))
        except Exception:
            self._initialized = False
        if not self._initialized:
            self._last_error = mt5.last_error()
        return self._initialized

    async def _call(self, fn: Callable[..., Any], *args: Any) -> Any:
        """Run one blocking terminal call under a lock, in a worker thread."""

        def job() -> Any:
            if not self._ensure():
                raise RuntimeError("MT5 terminal unavailable")
            out = fn(*args)
            self._last_ok = int(time.time())
            return out

        async with self._lock:
            try:
                return await asyncio.to_thread(job)
            except Exception as exc:
                self._initialized = False  # force reconnect on next call
                self._last_error = str(exc)
                raise

    # ------------------------------------------------------------- status
    async def status(self) -> dict[str, Any]:
        base: dict[str, Any] = {
            "available": self.available,
            "connected": False,
            "terminal": None,
            "account": None,
            "last_ok": self._last_ok,
            "last_error": self._last_error,
        }
        if not self.available:
            base["hint"] = (
                "MetaTrader5 is not installed on this host. Run the API on a "
                "Windows machine with the MT5 terminal, or leave MT5 features "
                "dormant - the rest of QUONTRA is unaffected."
            )
            return base
        try:

            def probe() -> tuple[Any, Any]:
                ti = mt5.terminal_info()
                ai = mt5.account_info()
                return ti, ai

            ti, ai = await self._call(probe)
        except Exception as exc:
            base["last_error"] = str(exc)
            return base
        base["connected"] = bool(ti and ti.connected)
        if ti is not None:
            base["terminal"] = {
                "name": ti.name,
                "company": ti.company,
                "build": ti.build,
                "path": ti.path,
            }
        if ai is not None:
            login = str(ai.login)
            base["account"] = {
                "login_masked": ("*" * max(0, len(login) - 2)) + login[-2:],
                "server": ai.server,
                "currency": ai.currency,
                "leverage": ai.leverage,
                "trade_allowed": ai.trade_allowed,
            }
        base["hint"] = (
            "Read-only bridge: QUONTRA never places, modifies or closes orders."
        )
        return base

    # -------------------------------------------------------- instruments
    async def instruments(self, ttl: int = 300) -> list[dict[str, Any]]:
        if self._instruments_cache and time.time() - self._instruments_cache[0] < ttl:
            return self._instruments_cache[1]

        def fetch() -> Any:
            syms = mt5.symbols_get() or []
            return [
                {
                    "symbol": s.name,
                    "display": getattr(s, "description", s.name) or s.name,
                    "path": getattr(s, "path", "") or "",
                    "visible": bool(getattr(s, "visible", False)),
                }
                for s in syms
            ]

        rows = await self._call(fetch)
        self._instruments_cache = (time.time(), rows)
        return rows

    async def resolve(self, requested: str) -> str | None:
        rows = await self.instruments()
        return resolve_symbol(requested, [r["symbol"] for r in rows])

    # -------------------------------------------------------------- data
    async def candles(self, symbol: str, timeframe: str, limit: int = 200) -> dict[str, Any]:
        if timeframe not in MT5_TIMEFRAMES:
            raise ValueError(
                f"MT5 does not support timeframe {timeframe!r}; use one of {sorted(MT5_TIMEFRAMES)}"
            )
        tf_seconds = TIMEFRAME_SECONDS[timeframe]
        broker_symbol = await self.resolve(symbol)
        if broker_symbol is None:
            raise ValueError(f"symbol {symbol!r} not found on this broker")

        def fetch() -> Any:
            mt5.symbol_select(broker_symbol, True)
            tf = getattr(mt5, MT5_TIMEFRAMES[timeframe])
            return mt5.copy_rates_from_pos(broker_symbol, tf, 0, limit)

        rates = await self._call(fetch)
        if rates is None:
            raise RuntimeError("MT5 returned no rates (symbol/timeframe unavailable)")
        rows = [
            {
                "time": int(r["time"]),
                "open": float(r["open"]),
                "high": float(r["high"]),
                "low": float(r["low"]),
                "close": float(r["close"]),
                "tick_volume": float(r["tick_volume"]),
            }
            for r in rates
        ]
        out = normalize_rows(rows, tf_seconds)
        out.update({"symbol": broker_symbol, "timeframe": timeframe})
        return out

    async def quote(self, symbol: str) -> dict[str, Any]:
        broker_symbol = await self.resolve(symbol)
        if broker_symbol is None:
            raise ValueError(f"symbol {symbol!r} not found on this broker")

        def fetch() -> tuple[Any, Any]:
            mt5.symbol_select(broker_symbol, True)
            return mt5.symbol_info_tick(broker_symbol), mt5.symbol_info(broker_symbol)

        tick, info = await self._call(fetch)
        if tick is None or info is None:
            raise RuntimeError("MT5 quote unavailable")
        bid, ask = float(tick.bid), float(tick.ask)
        return {
            "symbol": broker_symbol,
            "bid": bid,
            "ask": ask,
            "spread": round(ask - bid, int(info.digits)),
            "time": int(tick.time),
            "digits": info.digits,
            "point": info.point,
        }

    async def spec(self, symbol: str) -> dict[str, Any]:
        broker_symbol = await self.resolve(symbol)
        if broker_symbol is None:
            raise ValueError(f"symbol {symbol!r} not found on this broker")

        def fetch() -> Any:
            mt5.symbol_select(broker_symbol, True)
            return mt5.symbol_info(broker_symbol)

        info = await self._call(fetch)
        if info is None:
            raise RuntimeError("MT5 symbol spec unavailable")
        return {
            "symbol": broker_symbol,
            "description": info.description,
            "digits": info.digits,
            "point": info.point,
            "spread": info.spread,
            "volume_min": info.volume_min,
            "volume_max": info.volume_max,
            "volume_step": info.volume_step,
            "currency_profit": info.currency_profit,
            "trade_mode": info.trade_mode,
        }

    async def shutdown(self) -> None:
        if mt5 is None or not self._initialized:
            return
        try:
            await asyncio.to_thread(mt5.shutdown)
        except Exception:
            pass
        self._initialized = False
