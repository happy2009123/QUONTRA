"""Price-alert engine: 13 conditions, re-arm with cooldown, 30s evaluation.

Extracted from main.py so condition evaluation stays unit-testable without the
FastAPI app. `check_alerts` is driven by the app's alert loop and receives its
dependencies (db, market data, notify) as arguments.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from .indicators import macd, rsi, sma
from .marketdata.base import Candle

# how many 1h bars are fetched per symbol per tick (covers 24h change + indicators)
CANDLES_TIMEFRAME = "1h"
CANDLES_LIMIT = 150


@dataclass(frozen=True)
class ConditionSpec:
    key: str
    label: str
    # level: price column holds the price level
    # percent: price column holds a % change threshold (always positive)
    # rsi: price column holds the RSI threshold
    # multiple: price column holds a volume multiple of average
    # none: price column is unused (stored as 0)
    threshold: str  # "level" | "percent" | "rsi" | "multiple" | "none"
    uses_quote: bool = True
    uses_candles: bool = False
    default_period: int | None = None


CONDITIONS: dict[str, ConditionSpec] = {
    "above": ConditionSpec("above", "Price above", "level"),
    "below": ConditionSpec("below", "Price below", "level"),
    "crosses_above": ConditionSpec("crosses_above", "Crosses above", "level"),
    "crosses_below": ConditionSpec("crosses_below", "Crosses below", "level"),
    "pct_change_up": ConditionSpec(
        "pct_change_up", "24h change up", "percent", uses_candles=True
    ),
    "pct_change_down": ConditionSpec(
        "pct_change_down", "24h change down", "percent", uses_candles=True
    ),
    "rsi_above": ConditionSpec(
        "rsi_above", "RSI above", "rsi", uses_candles=True, default_period=14
    ),
    "rsi_below": ConditionSpec(
        "rsi_below", "RSI below", "rsi", uses_candles=True, default_period=14
    ),
    "macd_bullish": ConditionSpec(
        "macd_bullish", "MACD crosses up", "none", uses_candles=True
    ),
    "macd_bearish": ConditionSpec(
        "macd_bearish", "MACD crosses down", "none", uses_candles=True
    ),
    "sma_cross_above": ConditionSpec(
        "sma_cross_above", "Crosses above SMA", "none", uses_candles=True,
        default_period=50,
    ),
    "sma_cross_below": ConditionSpec(
        "sma_cross_below", "Crosses below SMA", "none", uses_candles=True,
        default_period=50,
    ),
    "volume_spike": ConditionSpec(
        "volume_spike", "Volume spike", "multiple", uses_candles=True,
        default_period=20,
    ),
}

CROSS_LEVEL_KEYS = ("crosses_above", "crosses_below")
LEVEL_KEYS = ("above", "below")


def get_spec(condition: str) -> ConditionSpec:
    spec = CONDITIONS.get(str(condition))
    if spec is None:
        raise ValueError(
            f"unknown condition '{condition}' — expected one of: "
            + ", ".join(sorted(CONDITIONS))
        )
    return spec


def _params(row: dict[str, Any]) -> dict[str, Any]:
    p = row.get("params")
    return p if isinstance(p, dict) else {}


def _period(row: dict[str, Any], spec: ConditionSpec) -> int:
    default = spec.default_period or 14
    try:
        value = int(_params(row).get("period", default))
    except (TypeError, ValueError):
        value = default
    return max(2, min(value, 500))


def _crossed_up(prev: float, cur: float, level: float) -> bool:
    return prev < level <= cur


def _crossed_down(prev: float, cur: float, level: float) -> bool:
    return prev > level >= cur


def evaluate(
    spec: ConditionSpec,
    row: dict[str, Any],
    px: float | None,
    candles: list[Candle] | None,
) -> tuple[bool | None, float]:
    """Evaluate one alert row.

    Returns ``(hit, trigger_value)``:
      * ``hit=True``  → fire now, ``trigger_value`` is stored as triggered_price
      * ``hit=False`` → condition not met
      * ``hit=None``  → required data unavailable this tick (retry next tick)
    """
    target = float(row.get("price") or 0)
    key = spec.key

    if key in LEVEL_KEYS:
        if px is None:
            return None, 0.0
        hit = px >= target if key == "above" else px <= target
        return hit, px

    if key in CROSS_LEVEL_KEYS:
        if px is None:
            return None, 0.0
        last = row.get("last_price")
        if last is None:
            return False, px  # first tick — records last_price, needs two ticks
        prev = float(last)
        if key == "crosses_above":
            return _crossed_up(prev, px, target), px
        return _crossed_down(prev, px, target), px

    if not candles or len(candles) < 3:
        return None, 0.0

    if key == "pct_change_up" or key == "pct_change_down":
        base = candles[-25] if len(candles) >= 25 else candles[0]
        if base.close <= 0:
            return None, 0.0
        ref = px if px is not None else candles[-1].close
        change = (ref - base.close) / base.close * 100.0
        if key == "pct_change_up":
            return change >= target, round(change, 6)
        return change <= -target, round(change, 6)

    if key == "rsi_above" or key == "rsi_below":
        series = rsi(candles, _period(row, spec))
        value = next((v for v in reversed(series) if v is not None), None)
        if value is None:
            return None, 0.0
        if key == "rsi_above":
            return value >= target, round(value, 6)
        return value <= target, round(value, 6)

    if key == "macd_bullish" or key == "macd_bearish":
        p = _params(row)
        try:
            fast = max(2, int(p.get("fast", 12)))
            slow = max(fast + 1, int(p.get("slow", 26)))
            signal = max(1, int(p.get("signal", 9)))
        except (TypeError, ValueError):
            fast, slow, signal = 12, 26, 9
        macd_line, signal_line, _ = macd(candles, fast, slow, signal)
        if len(macd_line) < 2:
            return None, 0.0
        m0, m1 = macd_line[-2], macd_line[-1]
        s0, s1 = signal_line[-2], signal_line[-1]
        if m0 is None or m1 is None or s0 is None or s1 is None:
            return None, 0.0
        hist = float(m1 - s1)
        if key == "macd_bullish":
            return m0 < s0 and m1 >= s1, round(hist, 6)
        return m0 > s0 and m1 <= s1, round(hist, 6)

    if key == "sma_cross_above" or key == "sma_cross_below":
        period = _period(row, spec)
        series = sma(candles, period)
        if len(series) < 2 or series[-1] is None or series[-2] is None:
            return None, 0.0
        prev_close = candles[-2].close
        cur_level = float(series[-1])
        prev_level = float(series[-2])
        ref = px if px is not None else candles[-1].close
        if key == "sma_cross_above":
            return _crossed_up(prev_close, ref, prev_level) and ref >= cur_level, round(
                ref, 6
            )
        # crossed_down uses prev bar vs prev SMA, confirmed live below current SMA
        if _crossed_down(prev_close, ref, prev_level) and ref <= cur_level:
            return True, round(ref, 6)
        return False, round(ref, 6)

    if key == "volume_spike":
        period = _period(row, spec)
        vols = [c.volume for c in candles]
        if len(vols) < period + 2:
            return None, 0.0
        avg = sum(vols[-1 - period : -1]) / period
        if avg <= 0:
            return None, 0.0
        ratio = vols[-1] / avg
        return ratio >= target, round(ratio, 6)

    return None, 0.0


def _parse_ts(value: Any) -> datetime | None:
    if not value or not isinstance(value, str):
        return None
    try:
        ts = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    return ts


# pre-0006_alerts_v2 shape — patches degrade until the migration runs
ALERT_LEGACY_COLS = frozenset(
    {
        "id", "user_id", "market", "symbol", "condition", "price", "note",
        "status", "triggered_at", "triggered_price", "created_at",
    }
)


async def _update_alert(db: Any, guard: dict[str, str], patch: dict[str, Any]) -> None:
    """Patch an alert row, dropping new columns until 0006_alerts_v2 runs."""
    try:
        await db.update("price_alerts", guard, patch)
        return
    except RuntimeError as exc:
        if "column" not in str(exc).lower():
            raise
    legacy = {k: v for k, v in patch.items() if k in ALERT_LEGACY_COLS}
    if legacy:
        await db.update("price_alerts", guard, legacy)


async def check_alerts(
    *,
    db: Any,
    md: Any,
    notify: Callable[..., Any],
) -> None:
    """Re-arm cooled-down alerts, then fire active ones whose condition is met.

    Quotes/candles are fetched once per unique (market, symbol) per tick.
    The status=eq.active guard on each update guarantees a row fires at most
    once even if two ticks ever overlap.
    """
    rows = await db.select(
        "price_alerts", {"status": "in.(active,triggered)"}, limit=500
    )
    if not rows:
        return
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()

    # ---- re-arm: triggered rows past their cooldown go back to active ------
    for row in rows:
        if row.get("status") != "triggered":
            continue
        try:
            cooldown = int(row.get("cooldown_minutes") or 60)
        except (TypeError, ValueError):
            cooldown = 60
        last = _parse_ts(row.get("last_fired_at") or row.get("triggered_at"))
        if last is None or now - last >= timedelta(minutes=cooldown):
            await _update_alert(
                db, {"id": f"eq.{row['id']}", "status": "eq.triggered"},
                {"status": "active"},
            )
            row["status"] = "active"

    active = [r for r in rows if r.get("status") == "active"]
    if not active:
        return

    # ---- gather quotes (level/cross/pct + live ref for candle conditions) --
    quotes: dict[tuple[str, str], float] = {}
    candle_rows: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for row in active:
        key = (str(row.get("market") or ""), str(row.get("symbol") or ""))
        if not key[0] or not key[1]:
            continue
        spec = CONDITIONS.get(str(row.get("condition")))
        if spec is None:
            continue
        if spec.uses_quote and key not in quotes:
            try:
                q = await md.quote(key[0], key[1])
                if q.last > 0:
                    quotes[key] = float(q.last)
            except Exception:
                pass  # provider hiccup — retry next tick
        if spec.uses_candles and key not in candle_rows:
            try:
                candle_rows[key] = await md.candles(
                    key[0], key[1], CANDLES_TIMEFRAME, CANDLES_LIMIT
                )
            except Exception:
                candle_rows[key] = []  # evaluated as unavailable this tick

    # ---- evaluate ----------------------------------------------------------
    for row in active:
        key = (str(row.get("market") or ""), str(row.get("symbol") or ""))
        spec = CONDITIONS.get(str(row.get("condition")))
        if spec is None or not key[0] or not key[1]:
            continue
        px = quotes.get(key)
        candles = candle_rows.get(key)
        hit, value = evaluate(spec, row, px, candles)
        if hit is None:
            continue

        if not hit:
            # keep cross detection armed with the latest price
            if spec.key in CROSS_LEVEL_KEYS and px is not None:
                last = row.get("last_price")
                if last is None or float(last) != px:
                    await _update_alert(
                        db, {"id": f"eq.{row['id']}", "status": "eq.active"},
                        {"last_price": px},
                    )
                    row["last_price"] = px
            continue

        target = float(row.get("price") or 0)
        try:
            fire_count = int(row.get("fire_count") or 0) + 1
        except (TypeError, ValueError):
            fire_count = 1
        await _update_alert(
            db, {"id": f"eq.{row['id']}", "status": "eq.active"},
            {
                "status": "triggered",
                "triggered_at": now_iso,
                "triggered_price": value,
                "last_fired_at": now_iso,
                "last_price": px if px is not None else value,
                "fire_count": fire_count,
            },
        )
        threshold_part = "" if spec.threshold == "none" else f" {target:g}"
        shown = px if px is not None else value
        title = f"{key[1]} {spec.label}{threshold_part} — now {shown:g}"
        try:
            await db.insert(
                "activity_feed",
                {
                    "id": str(uuid.uuid4()),
                    "kind": "alert",
                    "market": key[0],
                    "symbol": key[1],
                    "title": title,
                    "body": str(row.get("note") or ""),
                    "meta": {"alert_id": row["id"], "triggered_price": value},
                },
            )
        except Exception:
            pass  # feed insert is best-effort; the user notification still goes out
        await notify(
            "alert",
            f"Price alert: {title}",
            {
                "market": key[0],
                "symbol": key[1],
                "condition": spec.key,
                "target": target,
                "price": shown,
                "value": value,
            },
            user_id=str(row.get("user_id") or ""),
        )
