"""Market-structure analysis: swings, trend, S/R, BOS/CHOCH, FVG, order blocks, liquidity.

All functions are deterministic and only use candles up to the current bar
(index i considers candles[0..i]) — no look-ahead.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .marketdata.base import Candle


@dataclass
class SwingPoint:
    index: int
    price: float
    kind: str  # "high" | "low"
    time: int


@dataclass
class Level:
    price: float
    kind: str  # "support" | "resistance"
    touches: int
    first_index: int
    last_index: int
    strength: float  # 0..1


@dataclass
class FVG:
    index: int
    time: int
    kind: str  # "bullish" | "bearish"
    top: float
    bottom: float
    mitigated: bool = False

    @property
    def size(self) -> float:
        return self.top - self.bottom


@dataclass
class OrderBlock:
    index: int
    time: int
    kind: str  # "bullish" | "bearish"
    high: float
    low: float
    mitigated: bool = False


@dataclass
class StructureEvent:
    index: int
    time: int
    kind: str  # "BOS" | "CHOCH"
    direction: str  # "bullish" | "bearish"
    level: float


@dataclass
class StructureState:
    trend: str  # "bullish" | "bearish" | "neutral"
    bias: str  # "long" | "short" | "none"
    last_event: StructureEvent | None = None
    swing_highs: list[SwingPoint] = field(default_factory=list)
    swing_lows: list[SwingPoint] = field(default_factory=list)
    events: list[StructureEvent] = field(default_factory=list)
    higher_highs: int = 0
    higher_lows: int = 0
    lower_highs: int = 0
    lower_lows: int = 0


def find_swings(candles: list[Candle], lookback: int = 2) -> tuple[list[SwingPoint], list[SwingPoint]]:
    """Pivot highs/lows with `lookback` bars on each side (confirmed only,
    so the last `lookback` bars are never counted as pivots).

    Algebraically identical to the original genexpr version but allocates no
    generators: a pivot exists iff the bar is the unique-or-tied max (min) of
    all other bars in the window AND strictly beyond both side bars.
    """
    highs: list[SwingPoint] = []
    lows: list[SwingPoint] = []
    n = len(candles)
    lb = lookback
    if lb < 1:
        # historic behaviour: max() over an empty generator raises
        raise ValueError("max() arg is an empty sequence")
    for i in range(lb, n - lb):
        a = i - lb
        b = i + lb + 1
        omax: float | None = None  # max high over j != i
        omin: float | None = None  # min low over j != i
        for j in range(a, b):
            if j == i:
                continue
            c = candles[j]
            h = c.high
            if omax is None or h > omax:
                omax = h
            l = c.low
            if omin is None or l < omin:
                omin = l
        ca = candles[a]
        cb = candles[b - 1]
        smax = ca.high if ca.high > cb.high else cb.high
        smin = ca.low if ca.low < cb.low else cb.low
        hi = candles[i].high
        if hi >= omax and hi > smax:
            highs.append(SwingPoint(i, hi, "high", candles[i].time))
        lo = candles[i].low
        if lo <= omin and lo < smin:
            lows.append(SwingPoint(i, lo, "low", candles[i].time))
    return highs, lows


def analyze_structure(candles: list[Candle], lookback: int = 2) -> StructureState:
    highs, lows = find_swings(candles, lookback)
    state = StructureState(
        trend="neutral",
        bias="none",
        swing_highs=highs,
        swing_lows=lows,
    )
    if len(highs) < 2 and len(lows) < 2:
        return state

    # count HH/HL/LH/LL sequence from swing alternation
    seq: list[tuple[str, SwingPoint]] = []
    for h in highs:
        seq.append(("high", h))
    for l in lows:
        seq.append(("low", l))
    seq.sort(key=lambda x: x[1].index)

    prev: SwingPoint | None = None
    for kind, sp in seq:
        if prev is not None and prev.kind == kind:
            if kind == "high":
                if sp.price > prev.price:
                    state.higher_highs += 1
                else:
                    state.lower_highs += 1
            else:
                if sp.price > prev.price:
                    state.higher_lows += 1
                else:
                    state.lower_lows += 1
            prev = sp
        elif prev is None:
            prev = sp
        else:
            prev = sp

    # BOS / CHOCH from closes vs last confirmed swing
    last_high: SwingPoint | None = None
    last_low: SwingPoint | None = None
    current_dir = "neutral"
    # swing advances when i - lookback equals the pivot index — O(1) dict
    # lookups instead of scanning every swing on every bar
    highs_by_idx = {h.index: h for h in highs}
    lows_by_idx = {l.index: l for l in lows}
    for i, c in enumerate(candles):
        if last_high and c.close > last_high.price:
            kind = "BOS" if current_dir in ("neutral", "bullish") else "CHOCH"
            state.events.append(
                StructureEvent(i, c.time, kind, "bullish", last_high.price)
            )
            current_dir = "bullish"
        if last_low and c.close < last_low.price:
            kind = "BOS" if current_dir in ("neutral", "bearish") else "CHOCH"
            state.events.append(
                StructureEvent(i, c.time, kind, "bearish", last_low.price)
            )
            current_dir = "bearish"
        # advance swing references as pivots confirm
        h = highs_by_idx.get(i - lookback)
        if h is not None:
            last_high = h
        l = lows_by_idx.get(i - lookback)
        if l is not None:
            last_low = l

    if state.events:
        state.last_event = state.events[-1]

    hh, hl = state.higher_highs, state.higher_lows
    lh, ll = state.lower_highs, state.lower_lows
    if hh >= 1 and hl >= 1 and ll + lh <= hh + hl:
        state.trend, state.bias = "bullish", "long"
    elif lh >= 1 and ll >= 1 and hh + hl <= lh + ll:
        state.trend, state.bias = "bearish", "short"
    elif state.last_event:
        state.trend = state.last_event.direction
        state.bias = "long" if state.last_event.direction == "bullish" else "short"
    return state


def support_resistance(
    candles: list[Candle], max_levels: int = 6, tolerance_pct: float = 0.4
) -> list[Level]:
    """Cluster swing prices into levels; strength scales with touch count."""
    highs, lows = find_swings(candles, 2)
    prices = [h.price for h in highs] + [l.price for l in lows]
    if not prices:
        return []
    prices.sort()
    clusters: list[list[float]] = []
    for p in prices:
        if clusters:
            centre = sum(clusters[-1]) / len(clusters[-1])
            if abs(p - centre) / centre * 100 <= tolerance_pct:
                clusters[-1].append(p)
                continue
        clusters.append([p])
    levels: list[Level] = []
    last = candles[-1].close
    for cluster in clusters:
        if len(cluster) < 2:
            continue
        price = sum(cluster) / len(cluster)
        kind = "support" if price < last else "resistance"
        touches = len(cluster)
        levels.append(
            Level(
                price=price,
                kind=kind,
                touches=touches,
                first_index=0,
                last_index=len(candles) - 1,
                strength=min(1.0, touches / 5.0),
            )
        )
    levels.sort(key=lambda lv: lv.touches, reverse=True)
    return levels[:max_levels]


def find_fvgs(candles: list[Candle], min_gap_atr_mult: float = 0.0) -> list[FVG]:
    """3-candle fair value gaps. Gap exists when candle1.high < candle3.low
    (bullish) or candle1.low > candle3.high (bearish)."""
    fvgs: list[FVG] = []
    for i in range(2, len(candles)):
        c1, c2, c3 = candles[i - 2], candles[i - 1], candles[i]
        if c1.high < c3.low:
            fvgs.append(
                FVG(i - 1, c2.time, "bullish", bottom=c1.high, top=c3.low)
            )
        elif c1.low > c3.high:
            fvgs.append(
                FVG(i - 1, c2.time, "bearish", top=c1.low, bottom=c3.high)
            )
    # mitigation: later price trades back through the gap.
    # Boolean-only: equivalent to scanning forward for the first crossing bar,
    # so a suffix min of lows / suffix max of highs answers every gap in O(1).
    n = len(candles)
    if n:
        min_low = [0.0] * n
        max_high = [0.0] * n
        mn = candles[n - 1].low
        mx = candles[n - 1].high
        for j in range(n - 1, -1, -1):
            c = candles[j]
            if c.low < mn:
                mn = c.low
            min_low[j] = mn
            if c.high > mx:
                mx = c.high
            max_high[j] = mx
        for g in fvgs:
            s = g.index + 3
            if s >= n:
                continue
            if g.kind == "bullish":
                if min_low[s] <= g.bottom:
                    g.mitigated = True
            else:
                if max_high[s] >= g.top:
                    g.mitigated = True
    return fvgs


def find_order_blocks(candles: list[Candle], displacement_atr_mult: float = 1.5) -> list[OrderBlock]:
    """Last opposing candle before a displacement move (impulse > mult * ATR)."""
    from .indicators import atr

    atrs = atr(candles, 14)
    obs: list[OrderBlock] = []
    for i in range(1, len(candles)):
        a = atrs[i]
        if a is None or a == 0:
            continue
        body = abs(candles[i].close - candles[i].open)
        if body < displacement_atr_mult * a:
            continue
        if candles[i].close > candles[i].open:  # bullish impulse
            j = i - 1
            while j >= 0 and candles[j].close >= candles[j].open:
                j -= 1
            if j >= 0:
                obs.append(
                    OrderBlock(
                        j,
                        candles[j].time,
                        "bullish",
                        high=candles[j].high,
                        low=candles[j].low,
                    )
                )
        else:  # bearish impulse
            j = i - 1
            while j >= 0 and candles[j].close <= candles[j].open:
                j -= 1
            if j >= 0:
                obs.append(
                    OrderBlock(
                        j,
                        candles[j].time,
                        "bearish",
                        high=candles[j].high,
                        low=candles[j].low,
                    )
                )
    # mitigation via suffix min/max of closes — O(n) prep, O(1) per block,
    # identical boolean result to scanning forward from each block
    n = len(candles)
    if n:
        min_close = [0.0] * n
        max_close = [0.0] * n
        mn = candles[n - 1].close
        mx = candles[n - 1].close
        for j in range(n - 1, -1, -1):
            cl = candles[j].close
            if cl < mn:
                mn = cl
            min_close[j] = mn
            if cl > mx:
                mx = cl
            max_close[j] = mx
        for ob in obs:
            s = ob.index + 2
            if s >= n:
                continue
            if ob.kind == "bullish":
                if min_close[s] <= ob.low:
                    ob.mitigated = True
            else:
                if max_close[s] >= ob.high:
                    ob.mitigated = True
    return obs


def liquidity_sweeps(candles: list[Candle], lookback: int = 20) -> list[dict]:
    """Bars whose wick takes out a prior swing extreme then closes back inside —
    a classic liquidity grab / stop hunt.

    Sliding-window max/min via monotonic deques: identical values to the
    original per-bar max/min over `candles[i-lookback:i]`, O(n) total.
    """
    sweeps: list[dict] = []
    n = len(candles)
    if n <= lookback:
        return sweeps
    from collections import deque

    hi_q: deque[int] = deque()  # indices, decreasing highs
    lo_q: deque[int] = deque()  # indices, increasing lows
    # seed window [0, lookback) serving i = lookback
    for j in range(lookback):
        c = candles[j]
        while hi_q and candles[hi_q[-1]].high <= c.high:
            hi_q.pop()
        hi_q.append(j)
        while lo_q and candles[lo_q[-1]].low >= c.low:
            lo_q.pop()
        lo_q.append(j)
    for i in range(lookback, n):
        while hi_q and hi_q[0] < i - lookback:
            hi_q.popleft()
        while lo_q and lo_q[0] < i - lookback:
            lo_q.popleft()
        prior_high = candles[hi_q[0]].high
        prior_low = candles[lo_q[0]].low
        c = candles[i]
        if c.high > prior_high and c.close < prior_high:
            sweeps.append(
                {"index": i, "time": c.time, "kind": "sell-side", "level": prior_high}
            )
        elif c.low < prior_low and c.close > prior_low:
            sweeps.append(
                {"index": i, "time": c.time, "kind": "buy-side", "level": prior_low}
            )
        # c joins the window for i+1
        while hi_q and candles[hi_q[-1]].high <= c.high:
            hi_q.pop()
        hi_q.append(i)
        while lo_q and candles[lo_q[-1]].low >= c.low:
            lo_q.pop()
        lo_q.append(i)
    return sweeps


def premium_discount_zones(candles: list[Candle], lookback: int = 50) -> dict:
    """ICT premium/discount: range from recent swing high/low, equilibrium at 50%."""
    window = candles[-lookback:] if len(candles) >= lookback else candles
    high = max(c.high for c in window)
    low = min(c.low for c in window)
    eq = (high + low) / 2
    last = candles[-1].close
    zone = "premium" if last > eq else "discount"
    return {"high": high, "low": low, "equilibrium": eq, "zone": zone}


def liquidity_zones(candles: list[Candle]) -> list[dict]:
    """Equal highs/lows clusters (resting liquidity pools)."""
    highs, lows = find_swings(candles, 1)
    zones: list[dict] = []
    tol = (max(c.high for c in candles) - min(c.low for c in candles)) * 0.003
    for kind, pts in (("high", highs), ("low", lows)):
        used = set()
        for i, a in enumerate(pts):
            if i in used:
                continue
            group = [a]
            for j in range(i + 1, len(pts)):
                if abs(pts[j].price - a.price) <= tol:
                    group.append(pts[j])
                    used.add(j)
            if len(group) >= 2:
                zones.append(
                    {
                        "kind": "sell-side" if kind == "high" else "buy-side",
                        "price": sum(p.price for p in group) / len(group),
                        "touches": len(group),
                    }
                )
    return zones
