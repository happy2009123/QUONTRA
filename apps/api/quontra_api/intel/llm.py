"""Optional LLM reasoning layer.

Used only to *interpret and challenge* facts that the deterministic tools have
already produced. It can add rationale and alternative explanations; it can
never change prices, direction or confidence inputs, and every failure falls
back to the deterministic path (source stays "deterministic").
"""

from __future__ import annotations

import json
from typing import Any

import httpx

from ..config import get_settings

SYSTEM = """You are QUONTRA's reasoning critic for a trading intelligence system.
You receive VERIFIED facts computed by deterministic tools (market snapshot,
structure, liquidity, backtest statistics, risk math).
Rules:
1. Never invent prices, indicators or statistics that are not in the payload.
2. You may challenge the working hypothesis, propose an alternative explanation,
   and list what evidence would settle the question.
3. Answer with strict JSON only: {"challenge": str, "alternative": str, "confidence_adjustment": int}
   where confidence_adjustment is between -15 and 15.
"""


def _strip_fences(text: str) -> str:
    t = text.strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else t
        if t.endswith("```"):
            t = t[:-3]
    return t.strip()


async def reason_json(payload: dict[str, Any]) -> dict[str, Any] | None:
    """One bounded LLM call. Returns parsed dict or None (never raises)."""
    settings = get_settings()
    if not settings.ai_api_key:
        return None
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.post(
                settings.ai_base_url.rstrip("/") + "/chat/completions",
                headers={"Authorization": f"Bearer {settings.ai_api_key}"},
                json={
                    "model": settings.ai_model,
                    "messages": [
                        {"role": "system", "content": SYSTEM},
                        {"role": "user", "content": json.dumps(payload)[:6000]},
                    ],
                    "temperature": 0.2,
                    "max_tokens": 400,
                },
            )
            resp.raise_for_status()
            data = resp.json()
        content = (data.get("choices") or [{}])[0].get("message", {}).get("content") or ""
        parsed = json.loads(_strip_fences(content))
        if not isinstance(parsed, dict):
            return None
        adj = parsed.get("confidence_adjustment", 0)
        try:
            parsed["confidence_adjustment"] = max(-15, min(15, int(adj)))
        except (TypeError, ValueError):
            parsed["confidence_adjustment"] = 0
        return parsed
    except Exception:
        return None
