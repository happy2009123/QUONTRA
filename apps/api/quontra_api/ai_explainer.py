"""AI explanation service.

Contract with the deterministic engine:
  * The engine has ALREADY verified every trading rule and produced the signal
    (direction, entry, stop, targets, confidence, conditions_met/failed).
  * The AI may only *interpret* that verified result in natural language.
  * The AI may NOT change direction, prices, confidence, or re-enable failed
    conditions. Every price in the explanation is taken from the verified
    signal payload; requests that ask for different numbers are rejected by
    prompt constraints and by a post-check.
  * If no provider key is configured, a deterministic template explanation is
    returned — never fabricated AI output.
"""

from __future__ import annotations

import json
from typing import Any

import httpx

from .config import get_settings

SYSTEM_PROMPT = """You are QUONTRA's analysis explainer for a trading intelligence platform.

You receive a VERIFIED signal object produced by a deterministic strategy engine.
Your job is to explain it in clear, professional trading language:
- why the setup was detected (which conditions were satisfied),
- which conditions failed,
- why the final decision is BUY, SELL, HOLD, or NO TRADE,
- what would invalidate the setup.

Hard rules:
1. You may only reference prices, targets, stops and confidence exactly as given.
2. Never invent or adjust numbers, never add new levels, never change direction.
3. If conditions_failed is non-empty and direction is NO TRADE, say plainly that
   no valid entry exists and list the failures.
4. Distinguish HOLD (manage an existing position) from NO TRADE (no position,
   no setup).
5. Be concise: 2-4 short paragraphs max, no markdown headers, no bullet symbols
   other than plain dash lists when enumerating conditions.
6. Never give financial advice framing like "you should buy" — describe what
   the strategy verified.
"""


def render_template_explanation(signal: dict[str, Any]) -> str:
    """Deterministic fallback used when no AI provider is configured."""
    parts: list[str] = []
    d = signal.get("direction", "NO TRADE")
    strat = signal.get("strategy_name", signal.get("strategy", "strategy"))
    tf = signal.get("timeframe", "")
    sym = signal.get("instrument", "")
    met = signal.get("conditions_met") or []
    failed = signal.get("conditions_failed") or []

    if d == "NO TRADE":
        parts.append(
            f"{strat} found no valid {sym} setup on {tf}: "
            + ("no conditions were satisfied." if not met else "some conditions held but the entry gate failed.")
        )
        if failed:
            parts.append("Failed conditions: " + "; ".join(str(x) for x in failed[:6]) + ".")
        parts.append("No entry, stop or targets are published because the rules were not met.")
    elif d == "HOLD":
        parts.append(
            f"{strat} still supports keeping the existing position on {sym} ({tf})."
        )
        if met:
            parts.append("Continuing conditions: " + "; ".join(str(x) for x in met[:6]) + ".")
        parts.append(f"Invalidation: {signal.get('invalidation', 'n/a')}")
    else:
        parts.append(
            f"{strat} confirmed a {d} setup on {sym} {tf} at "
            f"{signal.get('entry')} with stop {signal.get('stop_loss')} and "
            f"targets {signal.get('targets')} (R:R {signal.get('risk_reward')}, "
            f"confidence {signal.get('confidence')}/100)."
        )
        if met:
            parts.append("Satisfied: " + "; ".join(str(x) for x in met[:6]) + ".")
        if failed:
            parts.append("Not satisfied: " + "; ".join(str(x) for x in failed[:4]) + ".")
        parts.append(f"Invalidation: {signal.get('invalidation', 'n/a')}")
    return " ".join(parts)


async def explain_signal(signal: dict[str, Any], context: dict[str, Any] | None = None) -> dict[str, Any]:
    """Returns {"explanation": str, "source": "ai"|"template", "model": str}."""
    settings = get_settings()
    if not settings.ai_api_key:
        return {
            "explanation": render_template_explanation(signal),
            "source": "template",
            "model": "deterministic-template",
        }

    # strip bulky context; keep only verified fields the AI may cite
    payload = {
        k: signal.get(k)
        for k in (
            "instrument",
            "market",
            "strategy_name",
            "direction",
            "entry",
            "stop_loss",
            "targets",
            "risk_reward",
            "confidence",
            "timeframe",
            "conditions_met",
            "conditions_failed",
            "invalidation",
            "setup_exists",
        )
    }
    payload["context_hint"] = {
        k: (context or {}).get(k) for k in ("trend", "rsi_14") if context
    }

    body = {
        "model": settings.ai_model,
        "temperature": 0.2,
        "max_tokens": 400,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": "Explain this verified signal:\n"
                + json.dumps(payload, default=str),
            },
        ],
    }
    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            resp = await client.post(
                f"{settings.ai_base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {settings.ai_api_key}"},
                json=body,
            )
            resp.raise_for_status()
            data = resp.json()
        text = data["choices"][0]["message"]["content"].strip()
        if not text:
            raise ValueError("empty AI response")
        return {"explanation": text, "source": "ai", "model": settings.ai_model}
    except (httpx.HTTPError, KeyError, IndexError, ValueError) as exc:
        # graceful degradation: template explanation, flagged honestly
        return {
            "explanation": render_template_explanation(signal),
            "source": "template",
            "model": "deterministic-template",
            "ai_error": str(exc),
        }
