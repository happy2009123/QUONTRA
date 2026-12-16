"""Outcome evaluation and accuracy accounting.

Learning here is measurement-only: outcomes are computed from prices that
actually occurred, and the resulting statistics inform the dashboard and
controlled configuration updates. Nothing self-modifies model weights.
"""

from __future__ import annotations

from typing import Any


def evaluate_outcome(decision: dict[str, Any], price: float) -> dict[str, Any]:
    action = decision.get("action")
    entry = decision.get("entry_zone")
    stop = decision.get("stop_loss")
    targets = decision.get("targets") or []
    if action == "HOLD" or not entry or not stop:
        return {"status": "no_thesis", "pnl_pct": 0.0}
    entry_px = (float(entry[0]) + float(entry[1])) / 2.0
    if entry_px <= 0:
        return {"status": "no_thesis", "pnl_pct": 0.0}
    if action == "BUY":
        pnl = (price - entry_px) / entry_px * 100.0
        if price <= stop:
            return {"status": "invalidated", "pnl_pct": round(pnl, 4)}
        if targets and price >= targets[0]:
            return {"status": "target_hit", "pnl_pct": round(pnl, 4)}
        return {"status": "open", "pnl_pct": round(pnl, 4)}
    pnl = (entry_px - price) / entry_px * 100.0
    if price >= stop:
        return {"status": "invalidated", "pnl_pct": round(pnl, 4)}
    if targets and price <= targets[0]:
        return {"status": "target_hit", "pnl_pct": round(pnl, 4)}
    return {"status": "open", "pnl_pct": round(pnl, 4)}


def accuracy_stats(outcomes: list[dict[str, Any]]) -> dict[str, Any]:
    decided = [o for o in outcomes if o.get("status") in ("target_hit", "invalidated")]
    wins = [o for o in decided if o.get("status") == "target_hit"]
    pnls = [float(o.get("pnl_pct") or 0.0) for o in decided]
    return {
        "total": len(outcomes),
        "decided": len(decided),
        "wins": len(wins),
        "losses": len(decided) - len(wins),
        "win_rate": round(len(wins) / len(decided), 4) if decided else 0.0,
        "avg_pnl_pct": round(sum(pnls) / len(pnls), 4) if pnls else 0.0,
        "open": len([o for o in outcomes if o.get("status") == "open"]),
    }
