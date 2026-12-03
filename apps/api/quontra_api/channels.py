"""Out-of-band notification delivery: Telegram bot + generic webhook.

Channels are configured per user under profiles.preferences.channels:
  {"telegram": {"enabled", "bot_token", "chat_id"},
   "webhook":  {"enabled", "url"}}

Delivery is best-effort: a failing channel never blocks signal generation.
"""

from __future__ import annotations

import logging
from typing import Any

import httpx

log = logging.getLogger("quontra.channels")


async def send_telegram(bot_token: str, chat_id: str, text: str) -> None:
    url = f"https://api.telegram.org/bot{bot_token}/sendMessage"
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(
            url, json={"chat_id": chat_id, "text": text[:4000]}
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"telegram HTTP {resp.status_code}: {resp.text[:200]}")


async def send_webhook(url: str, payload: dict[str, Any]) -> None:
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(url, json=payload)
        if resp.status_code >= 400:
            raise RuntimeError(f"webhook HTTP {resp.status_code}")


def _signal_body(payload: dict[str, Any]) -> str:
    parts: list[str] = []
    if payload.get("entry") is not None:
        parts.append(f"entry {payload['entry']}")
    if payload.get("stop_loss") is not None:
        parts.append(f"SL {payload['stop_loss']}")
    targets = payload.get("targets") or []
    if targets:
        parts.append("TP " + " / ".join(str(t) for t in targets))
    if payload.get("confidence") is not None:
        parts.append(f"confidence {payload['confidence']}")
    return " · ".join(parts)


async def deliver(
    prefs: dict[str, Any], kind: str, title: str, payload: dict[str, Any]
) -> list[str]:
    """Fan a notification out to every configured, enabled channel.

    Returns the list of channels that accepted the message.
    """
    channels = (prefs or {}).get("channels") or {}
    body = _signal_body(payload) if kind == "signal" else str(payload)[:500]
    text = f"QUONTRA · {title}" + (f"\n{body}" if body else "")
    delivered: list[str] = []

    tg = channels.get("telegram") or {}
    if tg.get("enabled") and tg.get("bot_token") and tg.get("chat_id"):
        try:
            await send_telegram(str(tg["bot_token"]), str(tg["chat_id"]), text)
            delivered.append("telegram")
        except Exception as exc:
            log.warning("telegram delivery failed: %s", exc)

    wh = channels.get("webhook") or {}
    if wh.get("enabled") and wh.get("url"):
        try:
            await send_webhook(
                str(wh["url"]),
                {"source": "quontra", "kind": kind, "title": title, "body": body},
            )
            delivered.append("webhook")
        except Exception as exc:
            log.warning("webhook delivery failed: %s", exc)

    return delivered
