"""Execution safety guard.

Real order execution is disabled in code (REAL_EXECUTION_ENABLED is False).
The guard is the single mechanical gate for any order the intel system
proposes: limits, duplicate protection, a kill switch and an audit trail.
Agent output is data; the guard checks it mechanically and an LLM can never
bypass it.
"""

from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass
from typing import Any

REAL_EXECUTION_ENABLED = False


@dataclass
class Limits:
    max_order_notional: float = 5_000.0
    max_open_positions: int = 5
    max_daily_loss_pct: float = 3.0
    duplicate_window_s: int = 60


class ExecutionGuard:
    def __init__(self, limits: Limits | None = None) -> None:
        self.limits = limits or Limits()
        self.kill_switch = False
        self.audit_log: deque[dict[str, Any]] = deque(maxlen=200)
        self._recent: dict[str, float] = {}

    @staticmethod
    def _key(order: dict[str, Any]) -> str:
        return (
            f"{order.get('market')}:{order.get('symbol')}:"
            f"{order.get('side')}:{order.get('quantity')}"
        )

    def check(
        self,
        order: dict[str, Any],
        open_positions: int = 0,
        day_pnl_pct: float = 0.0,
    ) -> tuple[bool, str]:
        if not order.get("paper", True):
            return False, "real execution is not authorised"
        if self.kill_switch:
            return False, "emergency stop engaged"
        notional = abs(float(order.get("notional") or 0))
        if notional <= 0:
            return False, "order notional must be positive"
        if notional > self.limits.max_order_notional:
            return (
                False,
                f"notional {notional:.2f} exceeds limit {self.limits.max_order_notional:.2f}",
            )
        if open_positions >= self.limits.max_open_positions:
            return False, "max open positions reached"
        if day_pnl_pct <= -abs(self.limits.max_daily_loss_pct):
            return False, "daily loss limit reached"
        last = self._recent.get(self._key(order))
        if last and time.time() - last < self.limits.duplicate_window_s:
            return False, "duplicate order within window"
        return True, "allowed"

    def record(self, order: dict[str, Any], allowed: bool, reason: str) -> dict[str, Any]:
        entry = {
            "order": order,
            "allowed": allowed,
            "reason": reason,
            "at": int(time.time()),
        }
        self.audit_log.append(entry)
        if allowed:
            self._recent[self._key(order)] = time.time()
        return entry
