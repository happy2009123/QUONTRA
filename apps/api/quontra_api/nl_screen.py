"""Natural-language screener: translate a request into a bounded filter spec.

Contract with the deterministic screener:
  * the parser may only TRANSLATE language into mechanical filters
    (market, % change, price, volume, range position, sort, limit);
  * it never invents instruments or numbers that are not in the text;
  * every filter is applied by the screener engine against real rows, and the
    response echoes the parsed spec so the user can see exactly what ran.
"""

from __future__ import annotations

import re
from typing import Any

MARKET_WORDS: dict[str, tuple[str, ...]] = {
    "crypto": ("crypto", "bitcoin", "btc", "ethereum", "eth", "coin", "token"),
    "india": ("india", "nifty", "sensex", "nse", "bse", "rupee", "banknifty", "inr"),
    "forex": ("forex", "fx", "currency", "eur/usd", "eurusd", "usd/jpy", "gbp/usd", "dollar"),
    "indices": ("indices", "index", "s&p", "sp500", "s and p", "dow", "nasdaq", "nikkei"),
}

_PCT = r"(\d+(?:\.\d+)?)\s*(?:%|percent)"
_NUM = r"(\d+(?:\.\d+)?)"


def _f(s: str) -> float:
    return float(s)


def _market_label(spec: dict[str, Any]) -> str:
    m = spec["market"]
    return f"market: {m}"


def parse_screen_query(q: str, default_market: str = "crypto") -> dict[str, Any]:
    """Parse into {market, min/max_change_pct, min/max_price, min_volume,
    range_pos_min/max, sort, desc, limit, understood[]}. Unrecognised text
    yields an empty filter set, never fabricated constraints."""
    text = " " + q.strip().lower() + " "
    spec: dict[str, Any] = {
        "market": default_market,
        "min_change_pct": None,
        "max_change_pct": None,
        "min_price": None,
        "max_price": None,
        "min_volume": None,
        "range_pos_min": None,
        "range_pos_max": None,
        "sort": "change_pct",
        "desc": True,
        "limit": 50,
        "understood": [],
    }

    for market, words in MARKET_WORDS.items():
        if any(re.search(r"\b" + re.escape(w) + r"\b", text) for w in words):
            spec["market"] = market
            break
    spec["understood"].append(_market_label(spec))

    # percent moves: "up more than 2%", "gain over 1.5%", "2% up"
    m = re.search(r"(?:up|gain|gainer|gaining|rising|higher)[^0-9%]{0,18}" + _PCT, text) or re.search(
        _PCT + r"\s*(?:up|gain|higher)", text
    )
    if m:
        spec["min_change_pct"] = _f(m.group(1))
        spec["understood"].append(f"change ≥ +{m.group(1)}%")
    m = re.search(
        r"(?:down|drop|dropping|fall|falling|loser|lower|decline)[^0-9%]{0,18}" + _PCT, text
    ) or re.search(_PCT + r"\s*(?:down|lower)", text)
    if m:
        spec["max_change_pct"] = -_f(m.group(1))
        spec["understood"].append(f"change ≤ −{m.group(1)}%")

    # bare win/lose words without a number
    if spec["min_change_pct"] is None and spec["max_change_pct"] is None:
        if re.search(r"\b(gainers?|up|rising|bullish)\b", text):
            spec["min_change_pct"] = 0.0
            spec["understood"].append("change > 0 (gainers)")
        elif re.search(r"\b(losers?|down|falling|bearish)\b", text):
            spec["max_change_pct"] = 0.0
            spec["understood"].append("change < 0 (losers)")

    # "above/over X%" / "below/under X%" only when a % signal is present
    if spec["min_change_pct"] is None:
        m = re.search(r"(?:above|over|more than|at least)\s*" + _PCT, text)
        if m:
            spec["min_change_pct"] = _f(m.group(1))
            spec["understood"].append(f"change ≥ +{m.group(1)}%")
    if spec["max_change_pct"] is None:
        m = re.search(r"(?:below|under|less than|at most)\s*" + _PCT, text)
        if m:
            spec["max_change_pct"] = _f(m.group(1))
            spec["understood"].append(f"change ≤ {m.group(1)}%")

    # price bounds: "price above 100", "under $5"
    m = re.search(r"(?:price\s*)?(?:above|over|higher than|>)\s*\$?" + _NUM + r"(?!\s*(?:%|percent))", text)
    if m and spec["min_change_pct"] is None:
        spec["min_price"] = _f(m.group(1))
        spec["understood"].append(f"price ≥ {m.group(1)}")
    m = re.search(r"(?:price\s*)?(?:below|under|cheaper than|<)\s*\$?" + _NUM + r"(?!\s*(?:%|percent))", text)
    if m and spec["max_change_pct"] is None:
        spec["max_price"] = _f(m.group(1))
        spec["understood"].append(f"price ≤ {m.group(1)}")

    # volume: "volume above 1m" or plain "high volume" → sort by volume
    m = re.search(r"volume\s*(?:above|over|>|at least)\s*" + _NUM + r"\s*(k|m|million|thousand)?", text)
    if m:
        mult = {"k": 1e3, "thousand": 1e3, "m": 1e6, "million": 1e6}.get(m.group(2) or "", 1.0)
        spec["min_volume"] = _f(m.group(1)) * mult
        spec["understood"].append(f"volume ≥ {m.group(1)}{m.group(2) or ''}")
    elif re.search(r"\b(volume|most active|liquid)\b", text):
        spec["sort"] = "volume"
        spec["understood"].append("sort: volume")

    # day-range position: breakout / near high vs near low
    if re.search(r"\b(breakouts?|near (?:the )?high|at (?:the )?high|strong)\b", text):
        spec["range_pos_min"] = 0.8
        spec["understood"].append("range position ≥ 80% (near high)")
    if re.search(r"\b(near (?:the )?low|at (?:the )?low|weak|oversold)\b", text):
        spec["range_pos_max"] = 0.2
        spec["understood"].append("range position ≤ 20% (near low)")

    # explicit sort request
    if re.search(r"\b(top|best|biggest)\b", text) and spec["sort"] == "change_pct":
        spec["understood"].append("sort: % change")

    m = re.search(r"\btop\s+(\d{1,3})\b", text)
    if m:
        spec["limit"] = max(1, min(int(m.group(1)), 60))
        spec["understood"].append(f"limit {spec['limit']}")

    return spec
