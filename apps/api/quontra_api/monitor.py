"""Signal monitoring service.

When a strategy is active for an instrument/timeframe, this service:
  * re-runs the analysis whenever fresh market data arrives (min interval guard),
  * detects newly confirmed setups,
  * updates existing signals (SL/TP levels, status),
  * detects invalidated setups,
  * avoids duplicate signals via deterministic dedupe keys,
  * records every signal with the conditions that produced it.
"""

from __future__ import annotations

import asyncio
import hashlib
import time
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

from .engine import AnalysisEngine
from .marketdata import MarketDataError, DataNotConfigured
from .strategies.base import BUY, HOLD, NO_TRADE, SELL

PersistFn = Callable[[dict[str, Any]], Awaitable[None]]
NotifyFn = Callable[[str, str, dict[str, Any]], Awaitable[None]]


@dataclass
class WatchTarget:
    user_id: str
    market: str
    symbol: str
    strategy_key: str
    timeframe: str
    params: dict[str, Any] = field(default_factory=dict)
    min_interval_s: int = 20
    last_run: float = 0.0
    last_direction: str | None = None
    active_signal_id: str | None = None

    @property
    def key(self) -> str:
        raw = f"{self.user_id}|{self.market}|{self.symbol}|{self.strategy_key}|{self.timeframe}"
        return hashlib.sha256(raw.encode()).hexdigest()[:32]


class SignalMonitor:
    def __init__(
        self,
        engine: AnalysisEngine,
        persist: PersistFn | None = None,
        notify: NotifyFn | None = None,
    ) -> None:
        self.engine = engine
        self.persist = persist
        self.notify = notify
        self.targets: dict[str, WatchTarget] = {}
        self.positions: dict[str, str] = {}  # "user|symbol" -> side
        self._task: asyncio.Task | None = None
        self._last_error: dict[str, str] = {}

    def add_target(self, target: WatchTarget) -> None:
        self.targets[target.key] = target

    def remove_target(self, key: str) -> None:
        self.targets.pop(key, None)

    def set_position(self, user_id: str, symbol: str, side: str | None) -> None:
        k = f"{user_id}|{symbol}"
        if side:
            self.positions[k] = side
        else:
            self.positions.pop(k, None)

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):
                pass

    async def _loop(self) -> None:
        while True:
            for target in list(self.targets.values()):
                now = time.time()
                if now - target.last_run < target.min_interval_s:
                    continue
                target.last_run = now
                await self._evaluate(target)
            await asyncio.sleep(2.0)

    async def _evaluate(self, t: WatchTarget) -> None:
        position = self.positions.get(f"{t.user_id}|{t.symbol}")
        try:
            result = await self.engine.analyze(
                t.market,
                t.symbol,
                t.strategy_key,
                t.timeframe,
                params=t.params,
                existing_position=position,
                include_mtf=False,
            )
        except (MarketDataError, DataNotConfigured) as exc:
            # never signal on bad data — record the error for the UI
            self._last_error[t.key] = str(exc)
            return
        except Exception as exc:
            self._last_error[t.key] = f"{type(exc).__name__}: {exc}"
            return

        self._last_error.pop(t.key, None)
        signal = result.signal
        direction = signal["direction"]
        dedupe = self._dedupe_key(t, signal)
        signal["dedupe_key"] = dedupe

        # no-trade with no setup: do not spam records, but expire an old active signal
        if direction == NO_TRADE and t.active_signal_id:
            signal["status"] = "invalidated"
            signal["id"] = t.active_signal_id
            await self._emit(t, signal, "setup_invalidated")
            t.active_signal_id = None
            t.last_direction = direction
            return

        if direction in (BUY, SELL):
            # duplicate avoidance: same direction already active for this strategy
            if t.last_direction == direction and t.active_signal_id:
                # update existing signal (levels may have improved)
                signal["id"] = t.active_signal_id
                signal["status"] = "active"
                await self._emit(t, signal, "signal_updated")
                return
            t.active_signal_id = signal["id"]
            t.last_direction = direction
            await self._emit(t, signal, "new_signal")
            if self.notify:
                await self.notify(
                    "signal",
                    f"{direction} {t.symbol} · {t.strategy_key} · {t.timeframe}",
                    {
                        "entry": signal.get("entry"),
                        "stop_loss": signal.get("stop_loss"),
                        "targets": signal.get("targets"),
                        "confidence": signal.get("confidence"),
                    },
                    getattr(t, "user_id", None),
                )
            return

        if direction == HOLD and t.active_signal_id:
            signal["id"] = t.active_signal_id
            signal["status"] = "active"
            await self._emit(t, signal, "position_managed")
            t.last_direction = HOLD
            return

        t.last_direction = direction

    def _dedupe_key(self, t: WatchTarget, signal: dict[str, Any]) -> str:
        """One active signal per user/symbol/strategy/timeframe/direction while
        the setup is unchanged; a different direction or a fresh setup after
        invalidation produces a new key."""
        entry = signal.get("entry")
        stop = signal.get("stop_loss")
        raw = (
            f"{t.user_id}|{t.symbol}|{t.strategy_key}|{t.timeframe}|"
            f"{signal['direction']}|{entry}|{stop}"
        )
        return hashlib.sha256(raw.encode()).hexdigest()[:40]

    async def _emit(self, t: WatchTarget, signal: dict[str, Any], event: str) -> None:
        signal["user_id"] = t.user_id
        signal["event"] = event
        if self.persist:
            await self.persist(signal)

    def status(self) -> list[dict[str, Any]]:
        return [
            {
                "key": t.key,
                "symbol": t.symbol,
                "market": t.market,
                "strategy": t.strategy_key,
                "timeframe": t.timeframe,
                "last_direction": t.last_direction,
                "last_error": self._last_error.get(t.key),
                "last_run": t.last_run,
            }
            for t in self.targets.values()
        ]
