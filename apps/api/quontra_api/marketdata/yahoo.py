"""Yahoo Finance market-data adapter — India indices/stocks and Forex pairs.

No API key required. Uses the public chart API:
  GET https://query1.finance.yahoo.com/v8/finance/chart/{symbol}
      ?interval={1m|5m|15m|30m|60m|1d}&range={8d|60d|2y|10y}

Rules:
  * Display symbols used by the app (NIFTY50, EUR/USD, …) are mapped to
    Yahoo-native symbols (^NSEI, EURUSD=X, …).
  * Yahoo has no 2h/4h/1W native intervals for these ranges — they are
    aggregated from 60m / 1d candles.
  * Never invent data: unknown symbols and provider failures raise
    MarketDataError with the provider's own message.
"""

from __future__ import annotations

import time
from typing import Any

import httpx

from .base import (
    TIMEFRAME_SECONDS,
    Candle,
    Instrument,
    Market,
    MarketDataError,
    MarketDataAdapter,
    MarketStatus,
    Quote,
)

# NSE session 09:15-15:30 IST = 03:45-10:00 UTC
IST_OFFSET_S = 19800
SESSION_START_S = 9 * 3600 + 15 * 60 - IST_OFFSET_S
SESSION_END_S = 15 * 3600 + 30 * 60 - IST_OFFSET_S

# display symbol -> (yahoo symbol, display name)
# Every entry verified live against Yahoo (2026-12-13): quote + real chart
# history (range=1y must return >100 bars — Yahoo carries quote-only stubs
# for some indices, which are unusable for charts and therefore excluded).
INDIA_CATALOG: dict[str, tuple[str, str]] = {
    # broad-market indices
    "NIFTY50": ("^NSEI", "NIFTY 50"),
    "NIFTY": ("^NSEI", "NIFTY 50"),
    "NIFTYNEXT50": ("^NSMIDCP", "NIFTY NEXT 50"),
    "NIFTY100": ("^CNX100", "NIFTY 100"),
    "NIFTY200": ("^CNX200", "NIFTY 200"),
    "NIFTY500": ("^CRSLDX", "NIFTY 500"),
    "NIFTYMIDCAP50": ("^NSEMDCP50", "NIFTY MIDCAP 50"),
    "NIFTYMIDCAP150": ("NIFTYMIDCAP150.NS", "NIFTY MIDCAP 150"),
    "NIFTYFIN": ("NIFTY_FIN_SERVICE.NS", "NIFTY FIN SERVICE"),
    "BANKNIFTY": ("^NSEBANK", "NIFTY BANK"),
    "SENSEX": ("^BSESN", "S&P BSE SENSEX"),
    "BSE100": ("BSE-100.BO", "S&P BSE 100"),
    "BSE200": ("BSE-200.BO", "S&P BSE 200"),
    "BSE500": ("BSE-500.BO", "S&P BSE 500"),
    "INDIAVIX": ("^INDIAVIX", "INDIA VIX"),
    # sector indices
    "NIFTYIT": ("^CNXIT", "NIFTY IT"),
    "NIFTYPHARMA": ("^CNXPHARMA", "NIFTY PHARMA"),
    "NIFTYFMCG": ("^CNXFMCG", "NIFTY FMCG"),
    "NIFTYMETAL": ("^CNXMETAL", "NIFTY METAL"),
    "NIFTYAUTO": ("^CNXAUTO", "NIFTY AUTO"),
    "NIFTYENERGY": ("^CNXENERGY", "NIFTY ENERGY"),
    "NIFTYPSUBANK": ("^CNXPSUBANK", "NIFTY PSU BANK"),
    "NIFTYSMLCAP": ("^CNXSC", "NIFTY SMLCAP 100"),
    "NIFTYINFRA": ("^CNXINFRA", "NIFTY INFRA"),
    "NIFTYREALTY": ("^CNXREALTY", "NIFTY REALTY"),
    "NIFTYMEDIA": ("^CNXMEDIA", "NIFTY MEDIA"),
    # equities
    "RELIANCE": ("RELIANCE.NS", "Reliance Industries"),
    "TCS": ("TCS.NS", "Tata Consultancy Services"),
    "HDFCBANK": ("HDFCBANK.NS", "HDFC Bank"),
    "INFY": ("INFY.NS", "Infosys"),
    "SBIN": ("SBIN.NS", "State Bank of India"),
    "ICICIBANK": ("ICICIBANK.NS", "ICICI Bank"),
    "BHARTIARTL": ("BHARTIARTL.NS", "Bharti Airtel"),
    "ITC": ("ITC.NS", "ITC Limited"),
    "KOTAKBANK": ("KOTAKBANK.NS", "Kotak Mahindra Bank"),
    "LT": ("LT.NS", "Larsen & Toubro"),
    "AXISBANK": ("AXISBANK.NS", "Axis Bank"),
    "ASIANPAINT": ("ASIANPAINT.NS", "Asian Paints"),
    "MARUTI": ("MARUTI.NS", "Maruti Suzuki"),
    "NTPC": ("NTPC.NS", "NTPC Limited"),
    "WIPRO": ("WIPRO.NS", "Wipro Limited"),
    "HCLTECH": ("HCLTECH.NS", "HCL Technologies"),
    "TECHM": ("TECHM.NS", "Tech Mahindra"),
    "SUNPHARMA": ("SUNPHARMA.NS", "Sun Pharmaceutical"),
    "TITAN": ("TITAN.NS", "Titan Company"),
    "BAJFINANCE": ("BAJFINANCE.NS", "Bajaj Finance"),
    "ONGC": ("ONGC.NS", "Oil & Natural Gas Corp"),
    "COALINDIA": ("COALINDIA.NS", "Coal India"),
    "ADANIPORTS": ("ADANIPORTS.NS", "Adani Ports & SEZ"),
    "INDUSINDBK": ("INDUSINDBK.NS", "IndusInd Bank"),
    "HINDUNILVR": ("HINDUNILVR.NS", "Hindustan Unilever"),
    "JSWSTEEL": ("JSWSTEEL.NS", "JSW Steel"),
    "TATASTEEL": ("TATASTEEL.NS", "Tata Steel"),
    "ULTRACEMCO": ("ULTRACEMCO.NS", "UltraTech Cement"),
    "CIPLA": ("CIPLA.NS", "Cipla Limited"),
    "DRREDDY": ("DRREDDY.NS", "Dr Reddy's Laboratories"),
    "APOLLOHOSP": ("APOLLOHOSP.NS", "Apollo Hospitals"),
    "BAJAJFINSV": ("BAJAJFINSV.NS", "Bajaj Finserv"),
    "POWERGRID": ("POWERGRID.NS", "Power Grid Corporation"),
    "NESTLEIND": ("NESTLEIND.NS", "Nestle India"),
    "GRASIM": ("GRASIM.NS", "Grasim Industries"),
}


def _is_index_yahoo(yahoo: str) -> bool:
    """True for index symbols: ^ prefixes plus NSE/BSE index stubs."""
    return yahoo.startswith("^") or yahoo.startswith("NIFTY") or yahoo.startswith("BSE-")


# World stock-market indices: app symbol -> (yahoo symbol, display name).
# Every entry verified live against Yahoo (2026-12-13): quote + real chart
# history (range=1y > 100 bars). Yahoo-native symbols keep their exact case.
INDICES_CATALOG: dict[str, tuple[str, str]] = {
    # United States
    "SP500": ("^GSPC", "S&P 500"),
    "DJIA": ("^DJI", "Dow Jones Industrial Average"),
    "NASDAQ": ("^IXIC", "NASDAQ Composite"),
    "NAS100": ("^NDX", "NASDAQ-100"),
    "RUSSELL2000": ("^RUT", "Russell 2000"),
    "NYSE": ("^NYA", "NYSE Composite"),
    "SP100": ("^OEX", "S&P 100"),
    "SP400": ("^MID", "S&P 400 MidCap"),
    "SOX": ("^SOX", "PHLX Semiconductor"),
    "VIX": ("^VIX", "CBOE Volatility Index"),
    "DJT": ("^DJT", "Dow Jones Transportation Avg"),
    "US10Y": ("^TNX", "US 10Y Treasury Yield"),
    # Europe
    "FTSE100": ("^FTSE", "FTSE 100"),
    "DAX": ("^GDAXI", "DAX"),
    "CAC40": ("^FCHI", "CAC 40"),
    "IBEX35": ("^IBEX", "IBEX 35"),
    "MIB": ("FTSEMIB.MI", "FTSE MIB"),
    "AEX": ("^AEX", "AEX"),
    "SMI": ("^SSMI", "Swiss Market Index"),
    "OMXS30": ("^OMX", "OMX Stockholm 30"),
    "ATX": ("^ATX", "ATX Austria"),
    "EUROSTOXX50": ("^STOXX50E", "EURO STOXX 50"),
    "STOXX600": ("^STOXX", "STOXX Europe 600"),
    "ISEQ": ("^ISEQ", "ISEQ All Share"),
    # Asia
    "NIKKEI": ("^N225", "Nikkei 225"),
    "HANGSENG": ("^HSI", "Hang Seng"),
    "SSE": ("000001.SS", "SSE Composite"),
    "SHENZHEN": ("399001.SZ", "Shenzhen Component"),
    "KOSPI": ("^KS11", "KOSPI"),
    "TAIWAN": ("^TWII", "Taiwan Weighted"),
    "STI": ("^STI", "Straits Times"),
    "ASX200": ("^AXJO", "S&P/ASX 200"),
    "ALLORD": ("^AORD", "All Ordinaries"),
    "JAKARTA": ("^JKSE", "Jakarta Composite"),
    # Americas
    "BOVESPA": ("^BVSP", "Ibovespa"),
    "TSX": ("^GSPTSE", "S&P/TSX Composite"),
    "IPC": ("^MXX", "IPC Mexico"),
    # Oceania / Middle East
    "NZX50": ("^NZ50", "S&P/NZX 50"),
    "TA35": ("TA35.TA", "TA-35"),
}

FOREX_CATALOG: list[str] = [
    "EUR/USD",
    "GBP/USD",
    "USD/JPY",
    "AUD/USD",
    "USD/CAD",
    "USD/CHF",
    "NZD/USD",
    "EUR/GBP",
    "EUR/JPY",
    "GBP/JPY",
    "AUD/JPY",
    "USD/SGD",
    "EUR/AUD",
    "GBP/AUD",
    "CHF/JPY",
    "USD/INR",
]

# timeframe -> (yahoo interval, yahoo range, aggregate factor or "week")
_TF_MAP: dict[str, tuple[str, str, int | str]] = {
    "1m": ("1m", "8d", 1),
    "3m": ("1m", "8d", 3),
    "5m": ("5m", "60d", 1),
    "15m": ("15m", "60d", 1),
    "30m": ("30m", "60d", 1),
    "1h": ("60m", "2y", 1),
    "2h": ("60m", "2y", 2),
    "4h": ("60m", "2y", 4),
    "1D": ("1d", "10y", 1),
    "1W": ("1d", "10y", "week"),
}

_BASE_SECONDS = {"1m": 60, "5m": 300, "15m": 900, "30m": 1800, "60m": 3600, "1d": 86400}

_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
    "Accept": "application/json",
}


class YahooAdapter(MarketDataAdapter):
    def __init__(self, market: Market) -> None:
        self.market = market
        self.provider = "yahoo"
        self._client = httpx.AsyncClient(timeout=15.0, headers=_HEADERS)
        self._instruments: list[Instrument] | None = None

    # ------------------------------------------------------------- mapping
    def _yahoo_symbol(self, symbol: str) -> str:
        raw = symbol.strip()
        if self.market == Market.INDICES:
            hit = INDICES_CATALOG.get(raw.upper())
            if hit:
                return hit[0]
            # pass Yahoo-native symbols through unchanged (case-sensitive)
            if raw.startswith("^") or "." in raw:
                return raw
            raise MarketDataError(f"Unknown world index: {symbol}")
        if self.market == Market.INDIA:
            hit = INDIA_CATALOG.get(raw.upper())
            if hit:
                return hit[0]
            if raw.upper().endswith(".NS") or raw.startswith("^"):
                return raw
            return f"{raw.upper()}.NS"
        if self.market == Market.CRYPTO:
            base = raw.upper()
            for suffix in ("USDT", "USDC", "USD"):
                if base.endswith(suffix) and len(base) > len(suffix):
                    base = base[: -len(suffix)]
                    break
            base = base.rstrip("-/")
            if not base or not base.isalnum():
                raise MarketDataError(f"Unknown crypto symbol: {symbol}")
            return f"{base}-USD"
        compact = raw.replace("/", "").replace("-", "").upper()
        if not compact or len(compact) != 6 or not compact.isalpha():
            raise MarketDataError(f"Unknown forex pair: {symbol}")
        return f"{compact}=X"

    @staticmethod
    def _aggregate(candles: list[Candle], factor: int | str, base_s: int) -> list[Candle]:
        if factor == 1:
            return candles
        buckets: dict[int, Candle] = {}
        order: list[int] = []
        for c in candles:
            if factor == "week":
                day = c.time // 86400
                wd = time.gmtime(c.time).tm_wday
                key = (day - wd) * 86400
            else:
                width = int(factor) * base_s
                key = c.time - c.time % width
            if key not in buckets:
                buckets[key] = Candle(
                    time=key, open=c.open, high=c.high, low=c.low, close=c.close,
                    volume=c.volume,
                )
                order.append(key)
            else:
                b = buckets[key]
                buckets[key] = Candle(
                    time=key,
                    open=b.open,
                    high=max(b.high, c.high),
                    low=min(b.low, c.low),
                    close=c.close,
                    volume=b.volume + c.volume,
                )
        return [buckets[k] for k in sorted(order)]

    # ------------------------------------------------------------- REST
    async def _chart(
        self,
        yahoo_symbol: str,
        interval: str,
        range_: str | None = None,
        period1: int | None = None,
        period2: int | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {"interval": interval}
        if period1 is not None and period2 is not None:
            params["period1"] = period1
            params["period2"] = period2
        else:
            params["range"] = range_ or "60d"
        try:
            resp = await self._client.get(
                "https://query1.finance.yahoo.com/v8/finance/chart/" + yahoo_symbol,
                params=params,
            )
        except httpx.HTTPError as exc:
            raise MarketDataError(f"Yahoo Finance error: {exc}") from exc
        if resp.status_code == 404:
            raise MarketDataError(
                f"Yahoo Finance has no data for '{yahoo_symbol}' on this market."
            )
        if resp.status_code >= 400:
            raise MarketDataError(
                f"Yahoo Finance error (HTTP {resp.status_code}) for '{yahoo_symbol}'."
            )
        data = resp.json()
        chart = data.get("chart") or {}
        if chart.get("error"):
            raise MarketDataError(
                f"Yahoo Finance error: {chart['error'].get('description') or chart['error']}"
            )
        results = chart.get("result") or []
        if not results:
            raise MarketDataError(f"Yahoo Finance returned no data for '{yahoo_symbol}'.")
        return results[0]

    async def list_instruments(self) -> list[Instrument]:
        if self._instruments is not None:
            return self._instruments
        if self.market == Market.INDIA:
            self._instruments = [
                Instrument(symbol=key, display=name, market=Market.INDIA,
                           metadata={"type": "index" if _is_index_yahoo(yahoo) else "equity",
                                     "source": "yahoo-finance"})
                for key, (yahoo, name) in INDIA_CATALOG.items() if key != "NIFTY"
            ]
        elif self.market == Market.INDICES:
            self._instruments = [
                Instrument(symbol=key, display=name, market=Market.INDICES,
                           metadata={"type": "index", "source": "yahoo-finance"})
                for key, (yahoo, name) in INDICES_CATALOG.items()
            ]
        else:
            self._instruments = [
                Instrument(symbol=p, display=p, market=Market.FOREX,
                           metadata={"type": "fx", "source": "yahoo-finance"})
                for p in FOREX_CATALOG
            ]
        return self._instruments

    async def get_candles(
        self,
        symbol: str,
        timeframe: str,
        limit: int = 300,
        end_time: int | None = None,
    ) -> list[Candle]:
        if timeframe not in TIMEFRAME_SECONDS:
            raise MarketDataError(f"Unsupported timeframe: {timeframe}")
        ysym = self._yahoo_symbol(symbol)
        y_interval, y_range, factor = _TF_MAP[timeframe]
        base_s = _BASE_SECONDS[y_interval]
        if end_time is not None:
            # historical page: request [end_time - span, end_time] via period1/2
            span = TIMEFRAME_SECONDS[timeframe] * max(limit, 10) + base_s * 4
            result = await self._chart(
                ysym,
                y_interval,
                period1=max(int(end_time) - span, 0),
                period2=int(end_time),
            )
        else:
            result = await self._chart(ysym, y_interval, y_range)
        stamps = result.get("timestamp") or []
        quote_blocks = (result.get("indicators") or {}).get("quote") or []
        q = quote_blocks[0] if quote_blocks else {}
        opens = q.get("open") or []
        highs = q.get("high") or []
        lows = q.get("low") or []
        closes = q.get("close") or []
        vols = q.get("volume") or []
        candles: list[Candle] = []
        for i, t in enumerate(stamps):
            try:
                o = opens[i]
                h = highs[i]
                lo = lows[i]
                cl = closes[i]
                if o is None or h is None or lo is None or cl is None:
                    continue
                o, h, lo, cl = float(o), float(h), float(lo), float(cl)
                if o <= 0 or h <= 0 or lo <= 0 or cl <= 0:
                    continue
                h = max(h, o, cl)
                lo = min(lo, o, cl)
                v = vols[i] if i < len(vols) and vols[i] is not None else 0.0
                candles.append(
                    Candle(time=int(t), open=o, high=h, low=lo, close=cl,
                           volume=float(v))
                )
            except (IndexError, TypeError, ValueError):
                continue
        candles.sort(key=lambda c: c.time)
        candles = self._aggregate(candles, factor, base_s)
        if end_time is not None:
            candles = [c for c in candles if c.time < int(end_time)]
        return candles[-limit:] if limit and len(candles) > limit else candles

    async def get_quote(self, symbol: str) -> Quote:
        ysym = self._yahoo_symbol(symbol)
        result = await self._chart(ysym, "1m", "1d")
        meta = result.get("meta") or {}
        price = meta.get("regularMarketPrice")
        if price is None:
            raise MarketDataError(f"Yahoo Finance returned no price for '{ysym}'.")
        px = float(price)
        prev = meta.get("chartPreviousClose") or meta.get("previousClose") or px
        now_ms = int(time.time() * 1000)
        return Quote(
            symbol=symbol,
            market=self.market,
            bid=px,
            ask=px,
            last=px,
            timestamp_ms=now_ms,
            source="yahoo-finance",
            stale=False,
        )

    async def get_status(self) -> MarketStatus:
        now = int(time.time())
        if self.market == Market.INDICES:
            # Union of the major sessions (UTC): Asia ~00:00-06:00,
            # Europe 07:00-15:30, US 14:30-21:00, Mon-Fri.
            day = time.gmtime(now).tm_wday
            tod = now % 86400
            open_now = day < 5 and (tod < 6 * 3600 or 7 * 3600 <= tod < 21 * 3600)
            if open_now:
                next_change = None
                if tod < 6 * 3600:
                    next_change = max(7 * 3600 - tod, 0) * 1000
                elif tod < 21 * 3600:
                    next_change = max(21 * 3600 - tod, 0) * 1000
            else:
                wait = 0
                if day >= 5:
                    wait = ((7 - day) * 86400) - tod + 7 * 3600
                elif tod >= 21 * 3600:
                    wait = (86400 - tod) + 7 * 3600
                elif tod >= 6 * 3600:
                    wait = 7 * 3600 - tod
                next_change = max(wait, 0) * 1000
            return MarketStatus(
                market=Market.INDICES,
                open=open_now,
                description=(
                    "Yahoo Finance · world indices — Asia/Europe/US sessions"
                    if open_now
                    else "Yahoo Finance · world indices — sessions vary by exchange"
                ),
                next_change_ms=next_change,
                timestamp_ms=now * 1000,
            )
        if self.market == Market.INDIA:
            day = time.gmtime(now).tm_wday
            tod = now % 86400
            open_now = day < 5 and SESSION_START_S <= tod < SESSION_END_S
            if open_now:
                next_change = max(SESSION_END_S - tod, 0) * 1000
            else:
                next_change = max(SESSION_START_S - tod, 0) * 1000
            return MarketStatus(
                market=Market.INDIA,
                open=open_now,
                description=(
                    "Yahoo Finance · NSE live (09:15–15:30 IST)"
                    if open_now
                    else "Yahoo Finance · NSE closed (09:15–15:30 IST)"
                ),
                next_change_ms=next_change,
                timestamp_ms=now * 1000,
            )
        day = time.gmtime(now).tm_wday
        tod = now % 86400
        if day <= 3:
            open_now = True
        elif day == 4:
            open_now = tod < 22 * 3600
        elif day == 6:
            open_now = tod >= 22 * 3600
        else:
            open_now = False
        if open_now:
            next_change = None
            if day == 4:
                next_change = max(22 * 3600 - tod, 0) * 1000
        else:
            if day == 5:
                wait = (2 * 86400 - tod) + 22 * 3600
            elif day == 4:
                wait = (22 * 3600 - tod) + 2 * 86400
            else:
                wait = max(22 * 3600 - tod, 0)
            next_change = wait * 1000
        return MarketStatus(
            market=Market.FOREX,
            open=open_now,
            description=(
                "Yahoo Finance FX · open (Sun 22:00–Fri 22:00 UTC)"
                if open_now
                else "Yahoo Finance FX · weekend closed (reopens Sun 22:00 UTC)"
            ),
            next_change_ms=next_change,
            timestamp_ms=now * 1000,
        )

    async def close(self) -> None:
        await self._client.aclose()
