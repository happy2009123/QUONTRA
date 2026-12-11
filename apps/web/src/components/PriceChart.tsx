"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  CrosshairMode,
  ColorType,
  LineStyle,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type IPriceLine,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type LogicalRange,
} from "lightweight-charts";
import { fetchCandles, wsUrl, type AnalyzeResponse, type CandlesResponse } from "@/lib/api";
import type { Market, Timeframe } from "@/lib/types";
import { fmtTime } from "@/lib/format";

const TIMEFRAMES: Timeframe[] = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"];

export function timeframeSeconds(tf: Timeframe): number {
  return (
    { "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "2h": 7200, "4h": 14400, "1D": 86400, "1W": 604800 } as Record<Timeframe, number>
  )[tf];
}

export interface LastCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

/** Live handle for parent-driven drawing / snapshot (registered on mount). */
export interface ApiHandle {
  chart: IChartApi;
  series: ISeriesApi<"Candlestick">;
}

function ema(vals: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(vals.length).fill(null);
  if (vals.length < period) return out;
  const k = 2 / (period + 1);
  let e = vals.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = e;
  for (let i = period; i < vals.length; i++) {
    e = vals[i] * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}

function sma(vals: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(vals.length).fill(null);
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    sum += vals[i];
    if (i >= period) sum -= vals[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function toLine(
  times: UTCTimestamp[],
  vals: (number | null)[],
  color: string,
  width = 1
): { time: UTCTimestamp; value: number }[] {
  const pts: { time: UTCTimestamp; value: number }[] = [];
  for (let i = 0; i < vals.length; i++) {
    if (vals[i] != null) pts.push({ time: times[i], value: vals[i] as number });
  }
  return pts.map((p) => ({ ...p, color, lineWidth: width }));
}

interface Props {
  market: Market;
  symbol: string;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  analysis?: AnalyzeResponse | null;
  onStatusChange?: (status: ChartStatus) => void;
  /** hide the built-in header — parents can render a custom one */
  hideHeader?: boolean;
  /** candle lookback limit for the first page (default 800; older pages lazy-load on scroll) */
  limit?: number;
  /** notified whenever the newest candle changes (REST load + live ticks) */
  onLastCandle?: (c: LastCandle | null) => void;
  /** overlay indicator keys: ema20 | ema50 | sma50 | bb20 */
  indicators?: string[];
  showGrid?: boolean;
  showVolume?: boolean;
  /** expose chart/series for parent drawing + screenshots */
  registerApi?: (h: ApiHandle | null) => void;
  /** bar replay: only render candles with time <= cursor (unix seconds); null = live */
  replayTo?: number | null;
  /** normalized compare overlay (second symbol rebased to 100 at first bar) */
  compare?: { market: Market; symbol: string } | null;
  /** full loaded candle range (unix seconds) — parents use it to seed replay */
  onCandlesLoaded?: (firstTime: number, lastTime: number) => void;
}

export interface ChartStatus {
  loading: boolean;
  error: string | null;
  source: string | null;
  lastUpdateMs: number | null;
  stale: boolean;
  wsConnected: boolean;
  candleCount: number;
}

function PriceChart({
  market,
  symbol,
  timeframe,
  onTimeframeChange,
  analysis,
  onStatusChange,
  hideHeader = false,
  limit,
  onLastCandle,
  indicators = [],
  showGrid = true,
  showVolume = true,
  registerApi,
  replayTo = null,
  compare = null,
  onCandlesLoaded,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onLastCandleRef = useRef(onLastCandle);
  const registerApiRef = useRef(registerApi);
  const candlesRef = useRef<CandlesResponse["candles"]>([]);
  const indSeriesRef = useRef<Map<string, ISeriesApi<"Line">[]>>(new Map());
  const historyLoadingRef = useRef(false);
  const hasMoreHistoryRef = useRef(true);
  const historyGenRef = useRef(0);
  const rebuildIndRef = useRef(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  // bump on every dataset apply (initial load, replay slice, history prepend)
  // so indicator overlays rebuild even when the bar count happens to be equal
  const [dataGen, setDataGen] = useState(0);
  // bump only on fresh REST loads — triggers compare-overlay realignment
  const [fullGen, setFullGen] = useState(0);
  const [compareInfo, setCompareInfo] = useState<{ symbol: string; pct: number } | null>(null);
  const replayToRef = useRef<number | null>(replayTo);
  const prevCursorRef = useRef<number | null>(replayTo);
  const compareSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const comparePtsRef = useRef<{ time: UTCTimestamp; value: number }[]>([]);
  const compareGenRef = useRef(0);
  const onCandlesLoadedRef = useRef(onCandlesLoaded);
  useEffect(() => {
    onCandlesLoadedRef.current = onCandlesLoaded;
    // a newly attached callback (pane just became active) needs the current
    // range — without this, replay on a switched pane uses the old pane's range
    const cs = candlesRef.current;
    if (onCandlesLoaded && cs.length > 0) {
      onCandlesLoaded(cs[0].time, cs[cs.length - 1].time);
    }
  }, [onCandlesLoaded]);
  useEffect(() => {
    replayToRef.current = replayTo;
  }, [replayTo]);
  useEffect(() => {
    onLastCandleRef.current = onLastCandle;
  }, [onLastCandle]);
  useEffect(() => {
    registerApiRef.current = registerApi;
  }, [registerApi]);

  const [status, setStatus] = useState<ChartStatus>({
    loading: true,
    error: null,
    source: null,
    lastUpdateMs: null,
    stale: false,
    wsConnected: false,
    candleCount: 0,
  });
  const [fullscreen, setFullscreen] = useState(false);
  const lastCandleRef = useRef<LastCandle | null>(null);

  const publishLast = useCallback((c: LastCandle | null) => {
    lastCandleRef.current = c;
    onLastCandleRef.current?.(c);
  }, []);

  const updateStatus = useCallback((patch: Partial<ChartStatus>) => {
    setStatus((prev) => ({ ...prev, ...patch }));
  }, []);

  // mirror status to parent (never call parent setState during our render)
  useEffect(() => {
    onStatusChange?.(status);
  }, [status, onStatusChange]);

  // ---------------------------------------------------------- chart setup
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#8b8b93",
        fontFamily: "var(--font-geist-sans), system-ui",
      },
      grid: {
        vertLines: { color: "rgba(35,35,38,0.6)" },
        horzLines: { color: "rgba(35,35,38,0.6)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#d4af37", width: 1, style: 3, labelBackgroundColor: "#d4af37" },
        horzLine: { color: "#d4af37", width: 1, style: 3, labelBackgroundColor: "#d4af37" },
      },
      rightPriceScale: { borderColor: "#232326" },
      timeScale: { borderColor: "#232326", timeVisible: true, secondsVisible: false },
      autoSize: true,
      handleScroll: true,
      handleScale: true,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#16c784",
      downColor: "#ea3943",
      borderUpColor: "#16c784",
      borderDownColor: "#ea3943",
      wickUpColor: "rgba(22,199,132,0.75)",
      wickDownColor: "rgba(234,57,67,0.75)",
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "vol",
    });
    chart.priceScale("vol").applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    markersRef.current = createSeriesMarkers(candleSeries, []);
    registerApiRef.current?.({ chart, series: candleSeries });

    return () => {
      registerApiRef.current?.(null);
      indSeriesRef.current.clear();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      markersRef.current = null;
    };
  }, []);

  // ------------------------------------------------- indicator overlays
  // runs when indicators change OR after candles load/reload/history prepend
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const wanted = new Set(indicators);
    if (wanted.size === 0 && indSeriesRef.current.size === 0) return;
    // full rebuild when candle data changes; selective when only keys change
    const rebuild = rebuildIndRef.current;
    rebuildIndRef.current = false;
    for (const [key, seriesArr] of indSeriesRef.current) {
      if (rebuild || !wanted.has(key)) {
        for (const s of seriesArr) {
          try {
            chart.removeSeries(s);
          } catch {
            /* already gone */
          }
        }
        indSeriesRef.current.delete(key);
      }
    }
    const cs = candlesRef.current;
    if (cs.length === 0) return;
    const times = cs.map((c) => c.time as UTCTimestamp);
    const closes = cs.map((c) => c.close);

    const add = (key: string, seriesList: ISeriesApi<"Line">[]) => {
      indSeriesRef.current.set(key, seriesList);
    };

    for (const key of wanted) {
      if (indSeriesRef.current.has(key)) continue;
      if (key === "ema20" || key === "ema50") {
        const period = key === "ema20" ? 20 : 50;
        const s = chart.addSeries(LineSeries, {
          color: key === "ema20" ? "#d4af37" : "#2196f3",
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        s.setData(toLine(times, ema(closes, period), key === "ema20" ? "#d4af37" : "#2196f3"));
        add(key, [s]);
      } else if (key === "sma50") {
        const s = chart.addSeries(LineSeries, {
          color: "#ff9800",
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        s.setData(toLine(times, sma(closes, 50), "#ff9800"));
        add(key, [s]);
      } else if (key === "bb20") {
        const mid = sma(closes, 20);
        const upper: (number | null)[] = [];
        const lower: (number | null)[] = [];
        for (let i = 0; i < closes.length; i++) {
          if (mid[i] == null) {
            upper.push(null);
            lower.push(null);
            continue;
          }
          const slice = closes.slice(Math.max(0, i - 19), i + 1);
          const mean = mid[i] as number;
          const variance =
            slice.reduce((a, v) => a + (v - mean) * (v - mean), 0) / slice.length;
          const sd = Math.sqrt(variance);
          upper.push(mean + 2 * sd);
          lower.push(mean - 2 * sd);
        }
        const mk = (vals: (number | null)[], color: string) => {
          const s = chart.addSeries(LineSeries, {
            color,
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
          });
          s.setData(toLine(times, vals, color));
          return s;
        };
        add(key, [
          mk(upper, "rgba(212,175,55,0.55)"),
          mk(mid, "rgba(139,139,147,0.8)"),
          mk(lower, "rgba(212,175,55,0.55)"),
        ]);
      }
    }
  }, [indicators, dataGen]);

  // --------------------------------------- compare overlay (rebased to 100)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const gen = ++compareGenRef.current;
    let cancelled = false;
    if (compareSeriesRef.current) {
      try {
        chart.removeSeries(compareSeriesRef.current);
      } catch {
        /* already gone */
      }
      compareSeriesRef.current = null;
    }
    comparePtsRef.current = [];
    setCompareInfo(null);
    if (!compare) return;
    void (async () => {
      try {
        const data = await fetchCandles(
          compare.market,
          compare.symbol,
          timeframe,
          limit ?? 800
        );
        if (cancelled || gen !== compareGenRef.current) return;
        const cmp = data.candles;
        const primary = candlesRef.current;
        if (!cmp.length || !primary.length) return;
        const base = cmp[0].close;
        if (!(base > 0)) return;
        // align each primary bar to the newest compare bar at or before it
        const pts: { time: UTCTimestamp; value: number }[] = [];
        let j = 0;
        for (const pc of primary) {
          while (j + 1 < cmp.length && cmp[j + 1].time <= pc.time) j++;
          if (cmp[j].time > pc.time) continue;
          pts.push({
            time: pc.time as UTCTimestamp,
            value: (cmp[j].close / base) * 100,
          });
        }
        if (!pts.length || cancelled || gen !== compareGenRef.current) return;
        const s = chart.addSeries(LineSeries, {
          priceScaleId: "cmp",
          color: "#2196f3",
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        try {
          chart.priceScale("cmp").applyOptions({
            scaleMargins: { top: 0.08, bottom: 0.08 },
          });
        } catch {
          /* overlay scale auto-created */
        }
        comparePtsRef.current = pts;
        const cursor = replayToRef.current;
        s.setData(
          cursor != null ? pts.filter((p) => (p.time as number) <= cursor) : pts
        );
        compareSeriesRef.current = s;
        setCompareInfo({
          symbol: compare.symbol,
          pct: pts[pts.length - 1].value - 100,
        });
      } catch {
        /* compare fetch failed — overlay dropped silently */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compare, timeframe, limit, fullGen]);

  // -------------------------------------------- apply dataset (shared path)
  // mode: "fit" = new dataset, fit content · "follow" = replay step, pin right
  // edge to the cursor bar · "restore" = exit replay, refit to full range
  const applyCandles = useCallback(
    (all: CandlesResponse["candles"], mode: "fit" | "follow" | "restore") => {
      const cs = candleSeriesRef.current;
      const vs = volumeSeriesRef.current;
      if (!cs || !vs) return;
      const cursor = replayToRef.current;
      const shown = cursor != null ? all.filter((c) => c.time <= cursor) : all;
      candlesRef.current = all;
      cs.setData(
        shown.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
      vs.setData(
        shown.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color:
            c.close >= c.open
              ? "rgba(22,199,132,0.35)"
              : "rgba(234,57,67,0.35)",
        }))
      );
      const chart = chartRef.current;
      if (chart) {
        if (mode === "fit" || mode === "restore") {
          chart.timeScale().fitContent();
        } else if (mode === "follow" && shown.length > 0) {
          try {
            chart.timeScale().setVisibleLogicalRange({
              from: Math.max(0, shown.length - 100),
              to: shown.length + 2,
            });
          } catch {
            /* range not ready yet */
          }
        }
      }
      const last = shown[shown.length - 1];
      publishLast(last ?? null);
      rebuildIndRef.current = true;
      setDataGen((g) => g + 1);
      updateStatus({ candleCount: shown.length });
    },
    [publishLast, updateStatus]
  );

  // ------------------------------------------ replay cursor → re-slice data
  const syncCompareSlice = useCallback(() => {
    const s = compareSeriesRef.current;
    if (!s) return;
    const pts = comparePtsRef.current;
    const cursor = replayToRef.current;
    s.setData(
      cursor != null ? pts.filter((p) => (p.time as number) <= cursor) : pts
    );
  }, []);

  useEffect(() => {
    const prev = prevCursorRef.current;
    prevCursorRef.current = replayTo;
    const full = candlesRef.current;
    if (full.length === 0) return;
    if (replayTo == null && prev != null) {
      applyCandles(full, "restore");
      syncCompareSlice();
    } else if (replayTo != null) {
      applyCandles(full, "follow");
      syncCompareSlice();
    }
  }, [replayTo, applyCandles, syncCompareSlice]);

  // ------------------------------------------------- load candles (REST)
  const loadCandles = useCallback(async () => {
    const gen = ++historyGenRef.current;
    historyLoadingRef.current = false;
    hasMoreHistoryRef.current = true;
    setHistoryLoading(false);
    updateStatus({ loading: true, error: null });
    publishLast(null);
    try {
      const data: CandlesResponse = await fetchCandles(
        market,
        symbol,
        timeframe,
        limit ?? 800
      );
      if (gen !== historyGenRef.current) return; // superseded (tf/symbol changed)
      if (!candleSeriesRef.current || !volumeSeriesRef.current) return;
      applyCandles(data.candles, replayToRef.current != null ? "follow" : "fit");
      setFullGen((g) => g + 1);
      const first = data.candles[0];
      const newest = data.candles[data.candles.length - 1];
      if (first && newest) onCandlesLoadedRef.current?.(first.time, newest.time);
      updateStatus({
        loading: false,
        source: data.source,
        // freshness = when WE received the data, not the candle's open time
        lastUpdateMs: Date.now(),
        stale: false,
      });
    } catch (e) {
      if (gen !== historyGenRef.current) return;
      updateStatus({
        loading: false,
        error: e instanceof Error ? e.message : "Failed to load candles",
        stale: true,
      });
    }
  }, [market, symbol, timeframe, limit, updateStatus, publishLast, applyCandles]);

  useEffect(() => {
    loadCandles();
  }, [loadCandles]);

  // --------------------------- lazy history: prepend older bars on scroll-left
  const loadOlderHistory = useCallback(async () => {
    if (replayToRef.current != null) return; // replay shows a fixed slice
    if (historyLoadingRef.current || !hasMoreHistoryRef.current) return;
    const existing = candlesRef.current;
    if (existing.length === 0) return;
    const gen = historyGenRef.current;
    historyLoadingRef.current = true;
    setHistoryLoading(true);
    try {
      const firstTime = existing[0].time;
      const pageSize = 500;
      const data = await fetchCandles(
        market,
        symbol,
        timeframe,
        pageSize,
        firstTime // strictly before our oldest bar
      );
      if (gen !== historyGenRef.current) return;
      const older = data.candles.filter((c) => c.time < firstTime);
      if (older.length === 0 || data.candles.length < pageSize) {
        hasMoreHistoryRef.current = false;
        return;
      }
      const cs = candleSeriesRef.current;
      const vs = volumeSeriesRef.current;
      const chart = chartRef.current;
      if (!cs || !vs || !chart) return;

      const range = chart.timeScale().getVisibleLogicalRange();
      const merged = [...older, ...existing];
      candlesRef.current = merged;

      cs.setData(
        merged.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
      vs.setData(
        merged.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color:
            c.close >= c.open
              ? "rgba(22,199,132,0.35)"
              : "rgba(234,57,67,0.35)",
        }))
      );
      // keep the viewport pinned where the user was looking
      if (range) {
        chart.timeScale().setVisibleLogicalRange({
          from: range.from + older.length,
          to: range.to + older.length,
        });
      }
      rebuildIndRef.current = true;
      setDataGen((g) => g + 1);
      updateStatus({ candleCount: merged.length });
    } catch {
      /* transient fetch failure — next scroll retries */
    } finally {
      if (gen === historyGenRef.current) {
        historyLoadingRef.current = false;
        setHistoryLoading(false);
      }
    }
  }, [market, symbol, timeframe, updateStatus]);

  // subscribe once per chart instance; loadOlderHistory identity changes are
  // tracked via a ref so we don't tear down the subscription every render
  const loadOlderRef = useRef(loadOlderHistory);
  useEffect(() => {
    loadOlderRef.current = loadOlderHistory;
  }, [loadOlderHistory]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const ts = chart.timeScale();
    const handler = (range: LogicalRange | null) => {
      if (!range) return;
      // near the left edge → fetch the previous page of history
      if (range.from <= 30) void loadOlderRef.current();
    };
    ts.subscribeVisibleLogicalRangeChange(handler);
    return () => ts.unsubscribeVisibleLogicalRangeChange(handler);
  }, []);

  // ------------------------------------------------- grid / volume toggles
  useEffect(() => {
    chartRef.current?.applyOptions({
      grid: {
        vertLines: { color: showGrid ? "rgba(35,35,38,0.6)" : "transparent" },
        horzLines: { color: showGrid ? "rgba(35,35,38,0.6)" : "transparent" },
      },
    });
  }, [showGrid]);

  useEffect(() => {
    volumeSeriesRef.current?.applyOptions({ visible: showVolume });
  }, [showVolume]);

  // --------------------------------------- live updates via WebSocket
  useEffect(() => {
    let cancelled = false;
    let staleTimer: ReturnType<typeof setInterval> | null = null;

    function connect() {
      if (cancelled) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl());
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ op: "subscribe", symbols: [symbol], market }));
        updateStatus({ wsConnected: true });
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "quote" && msg.data?.symbol === symbol) {
            if (replayToRef.current != null) return; // frozen historical view
            const q = msg.data;
            const cs = candleSeriesRef.current;
            const vs = volumeSeriesRef.current;
            if (!cs || !q.last) return;
            const t = Math.floor(q.timestamp / 1000);
            // live tick updates the current (or new) candle without reload
            const tfSeconds = timeframeSeconds(timeframe);
            const bucket = Math.floor(t / tfSeconds) * tfSeconds;
            const prev = lastCandleRef.current;
            if (prev && prev.time === bucket) {
              const next = {
                time: bucket as UTCTimestamp,
                open: prev.open,
                high: Math.max(prev.high, q.last),
                low: Math.min(prev.low, q.last),
                close: q.last,
                volume: prev.volume ?? 0,
              };
              cs.update(next);
              publishLast(next);
              vs?.update({
                time: bucket as UTCTimestamp,
                value: next.volume,
                color:
                  next.close >= next.open
                    ? "rgba(22,199,132,0.35)"
                    : "rgba(234,57,67,0.35)",
              });
            } else {
              const next = {
                time: bucket as UTCTimestamp,
                open: q.last,
                high: q.last,
                low: q.last,
                close: q.last,
                volume: 0,
              };
              cs.update(next);
              publishLast(next);
              vs?.update({
                time: bucket as UTCTimestamp,
                value: 0,
                color: "rgba(22,199,132,0.35)",
              });
            }
            updateStatus({ lastUpdateMs: Date.now(), stale: false });
          } else if (msg.type === "heartbeat") {
            if (msg.stale && replayToRef.current == null) updateStatus({ stale: true });
          }
        } catch {
          /* malformed frame ignored */
        }
      };
      ws.onclose = () => {
        updateStatus({ wsConnected: false });
        scheduleReconnect();
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          /* already closed */
        }
      };
    }

    function scheduleReconnect() {
      if (cancelled) return;
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      reconnectRef.current = setTimeout(connect, 3000);
    }

    connect();

    // client-side staleness watchdog (never signals from stale data silently)
    staleTimer = setInterval(() => {
      setStatus((prev) => {
        if (replayToRef.current != null) return prev; // replay is intentionally historical
        if (prev.lastUpdateMs && Date.now() - prev.lastUpdateMs > 60_000) {
          return { ...prev, stale: true };
        }
        return prev;
      });
    }, 10_000);

    return () => {
      cancelled = true;
      if (staleTimer) clearInterval(staleTimer);
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      try {
        wsRef.current?.close();
      } catch {
        /* noop */
      }
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, timeframe, market]);

  // ------------------------------------- overlays: SL / targets / markers
  useEffect(() => {
    const cs = candleSeriesRef.current;
    if (!cs) return;
    // clear previous price lines
    for (const line of priceLinesRef.current) {
      try {
        cs.removePriceLine(line);
      } catch {
        /* series replaced */
      }
    }
    priceLinesRef.current = [];
    markersRef.current?.setMarkers([]);

    const sig = analysis?.signal;
    if (!sig) return;

    const mk = (price: number, title: string, color: string, style: LineStyle = LineStyle.Dashed) =>
      priceLinesRef.current.push(
        cs.createPriceLine({
          price,
          color,
          lineWidth: 1,
          lineStyle: style,
          axisLabelVisible: true,
          title,
        })
      );

    if (sig.direction === "BUY" || sig.direction === "SELL") {
      if (sig.entry != null) mk(sig.entry, "ENTRY", "#d4af37", LineStyle.Dashed);
      if (sig.stop_loss != null) mk(sig.stop_loss, "SL", "#ea3943", LineStyle.LargeDashed);
      sig.targets.forEach((t, i) => mk(t, `T${i + 1}`, "#16c784", LineStyle.Dotted));
    }

    const ctx = analysis?.signal.context as
      | { support_resistance?: { level: number; kind: string }[]; unmitigated_fvgs?: { top: number; bottom: number; kind: string }[] }
      | undefined;
    ctx?.support_resistance?.slice(0, 4).forEach((lv) => {
      mk(
        lv.level,
        lv.kind === "support" ? "S" : "R",
        lv.kind === "support" ? "rgba(22,199,132,0.5)" : "rgba(234,57,67,0.5)",
        LineStyle.Dotted
      );
    });
    // FVG midlines as annotations
    ctx?.unmitigated_fvgs?.slice(0, 3).forEach((g) => {
      mk(
        (g.top + g.bottom) / 2,
        g.kind === "bullish" ? "FVG↑" : "FVG↓",
        "rgba(212,175,55,0.55)",
        LineStyle.Solid
      );
    });

    // entry/exit markers
    const markers: SeriesMarker<Time>[] = [];
    if (sig.direction === "BUY" && sig.entry != null) {
      markers.push({
        time: Math.floor(Date.now() / 1000) - 60 as UTCTimestamp,
        position: "belowBar",
        color: "#16c784",
        shape: "arrowUp",
        text: "BUY",
      });
    } else if (sig.direction === "SELL" && sig.entry != null) {
      markers.push({
        time: Math.floor(Date.now() / 1000) - 60 as UTCTimestamp,
        position: "aboveBar",
        color: "#ea3943",
        shape: "arrowDown",
        text: "SELL",
      });
    }
    if (markers.length) markersRef.current?.setMarkers(markers);
  }, [analysis]);

  // --------------------------------------------------------- staleness tick
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const toggleFullscreen = () => {
    const el = containerRef.current?.parentElement?.parentElement;
    if (!document.fullscreenElement) {
      el?.requestFullscreen?.().catch(() => undefined);
    } else {
      document.exitFullscreen?.().catch(() => undefined);
    }
  };

  // keep the button in sync with ESC / native exits
  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const age = status.lastUpdateMs ? nowMs - status.lastUpdateMs : null;

  return (
    <div className="flex h-full min-h-0 flex-col rounded-lg border border-border bg-panel">
      {/* header */}
      {!hideHeader && (
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <span className="text-sm font-medium text-text">{symbol}</span>
        <span className="rounded border border-border px-1.5 py-0.5 text-[10px] uppercase text-muted">
          {market}
        </span>
        {replayTo != null && (
          <span className="rounded border border-gold/50 bg-gold/10 px-1.5 py-0.5 text-[10px] font-semibold text-gold">
            REPLAY
          </span>
        )}
        {compareInfo && (
          <span className="rounded border border-[#2196f3]/50 bg-[#2196f3]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#2196f3]">
            vs {compareInfo.symbol} {compareInfo.pct >= 0 ? "+" : ""}
            {compareInfo.pct.toFixed(2)}%
          </span>
        )}

        <div className="flex flex-wrap gap-1">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              onClick={() => onTimeframeChange(tf)}
              className={`rounded px-2 py-1 text-[11px] transition-colors ${
                tf === timeframe
                  ? "bg-gold text-black"
                  : "text-muted hover:bg-panel-2 hover:text-text"
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-2 text-[11px]">
          {status.wsConnected ? (
            <span className="flex items-center gap-1 text-bull">
              <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-bull" />
              LIVE
            </span>
          ) : (
            <span className="text-bear">WS OFF</span>
          )}
          {status.stale && replayTo == null && (
            <span className="rounded border border-bear/50 bg-bear/10 px-1.5 py-0.5 text-bear">
              STALE DATA
            </span>
          )}
          <span className="text-muted" title={status.source ?? undefined}>
            {status.source ?? "—"}
          </span>
          <span className="text-muted">
            {status.lastUpdateMs
              ? fmtTime(Math.floor(status.lastUpdateMs / 1000))
              : "—"}
          </span>
          <button
            onClick={toggleFullscreen}
            className="rounded border border-border px-2 py-1 text-muted hover:border-gold/50 hover:text-gold"
            title="Fullscreen"
          >
            {fullscreen ? "⛶" : "⤢"}
          </button>
        </div>
      </div>
      )}

      {/* status banner */}
      {status.error && (
        <div className="border-b border-bear/40 bg-bear/10 px-3 py-2 text-xs text-bear">
          {status.error} — no signal can be generated from invalid data.
        </div>
      )}
      {status.stale && !status.error && replayTo == null && (
        <div className="border-b border-gold/40 bg-gold/10 px-3 py-2 text-xs text-gold">
          Data is stale (last update {age ? Math.round(age / 1000) : "?"}s ago). Signals
          are suppressed until fresh data arrives.
        </div>
      )}

      {/* chart */}
      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="absolute inset-0" />
        {status.loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-panel/70 text-sm text-muted">
            Loading {symbol} · {timeframe}…
          </div>
        )}
        {!status.loading && historyLoading && (
          <div className="pointer-events-none absolute left-2 top-2 rounded border border-border bg-panel/90 px-2 py-1 text-[10px] text-muted">
            Loading history…
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(PriceChart);
