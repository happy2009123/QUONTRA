"""Notification service: configurable events for signals and position events."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


DEFAULT_CHANNELS = {
    "signal": {"enabled": True, "min_confidence": 0},
    "position": {"enabled": True},
    "backtest": {"enabled": False},
    "system": {"enabled": True},
}


@dataclass
class NotificationSettings:
    channels: dict[str, dict[str, Any]] = field(
        default_factory=lambda: {k: dict(v) for k, v in DEFAULT_CHANNELS.items()}
    )
    quiet_hours: bool = False

    @classmethod
    def from_user_prefs(cls, prefs: dict[str, Any] | None) -> "NotificationSettings":
        prefs = prefs or {}
        s = cls()
        for name, defaults in DEFAULT_CHANNELS.items():
            user_ch = (prefs.get("notifications") or {}).get(name)
            if isinstance(user_ch, dict):
                s.channels[name] = {**defaults, **user_ch}
        s.quiet_hours = bool(prefs.get("quiet_hours", False))
        return s


class NotificationService:
    def __init__(self) -> None:
        self._subscribers: dict[str, list[Any]] = {}

    def subscribe(self, user_id: str, send) -> None:
        self._subscribers.setdefault(user_id, []).append(send)

    def unsubscribe(self, user_id: str, send) -> None:
        subs = self._subscribers.get(user_id, [])
        if send in subs:
            subs.remove(send)

    async def push(
        self,
        kind: str,
        title: str,
        payload: dict[str, Any],
        user_id: str | None = None,
        settings: NotificationSettings | None = None,
    ) -> dict[str, Any]:
        settings = settings or NotificationSettings()
        channel = settings.channels.get(kind, {"enabled": True})
        conf = payload.get("confidence")
        if not channel.get("enabled", True):
            return {"delivered": False, "reason": f"channel '{kind}' disabled"}
        if conf is not None and conf < int(channel.get("min_confidence", 0)):
            return {"delivered": False, "reason": "below confidence threshold"}
        if settings.quiet_hours:
            return {"delivered": False, "reason": "quiet hours"}

        event = {
            "kind": kind,
            "title": title,
            "payload": payload,
        }
        delivered = 0
        targets = [user_id] if user_id else list(self._subscribers.keys())
        for uid in targets:
            for send in self._subscribers.get(uid, []):
                try:
                    await send(event)
                    delivered += 1
                except Exception:
                    pass
        return {"delivered": delivered > 0, "event": event}
