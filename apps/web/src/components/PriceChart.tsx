"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  BarSeries,
  AreaSeries,
  BaselineSeries,
  CrosshairMode,
  ColorType,
  LineStyle,
  PriceScaleMode,
  createSeriesMarkers,
  createTextWatermark,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type IPriceLine,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type LogicalRange,
  type MouseEventParams,
  type IPaneApi,
  type SeriesType,
  type ITextWatermarkPluginApi,
} from "lightweight-charts";
import {
  Crosshair,
  MousePointer2,
  PenLine,
  Ruler,
  Spline,
  StickyNote,
  TrendingUp,
  Type,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { fetchCandles, wsUrl, type AnalyzeResponse, type CandlesResponse } from "@/lib/api";
import type { Market, Timeframe } from "@/lib/types";
import { fmtCompact, fmtPrice, fmtTime } from "@/lib/format";
import {
  computeIndicator,
  indicatorMeta,
  instLabel,
  normalizeIndicators,
  type ComputedOutput,
  type IndicatorInst,
} from "@/lib/indicators";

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
  series: ISeriesApi<SeriesType>;
}

interface IndEntryLine {
  label: string;
  color: string;
  value: number;
}

interface IndEntry {
  id: string;
  name: string;
  lines: IndEntryLine[];
}

function fmtIndVal(v: number): string {
  const a = Math.abs(v);
  if (a >= 1000) return Math.round(v).toLocaleString("en-US");
  if (a >= 1) return v.toFixed(2);
  return v.toPrecision(4);
}

function fmtCountdown(sec: number): string {
  if (sec <= 0) return "0s";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export type ChartType =
  | "candles"
  | "hollow"
  | "bars"
  | "line"
  | "area"
  | "baseline"
  | "heikin";

export type ScaleMode = "normal" | "log" | "percent";

type MainPoint = Parameters<ISeriesApi<SeriesType>["setData"]>[0][number];

function heikin(candles: CandlesResponse["candles"]): CandlesResponse["candles"] {
  let po = 0;
  let pc = 0;
  return candles.map((c, i) => {
    const close = (c.open + c.high + c.low + c.close) / 4;
    const open = i === 0 ? (c.open + c.close) / 2 : (po + pc) / 2;
    po = open;
    pc = close;
    return {
      time: c.time,
      open,
      high: Math.max(c.high, open, close),
      low: Math.min(c.low, open, close),
      close,
      volume: c.volume,
    };
  });
}

function mainPoints(
  candles: CandlesResponse["candles"],
  type: ChartType
): MainPoint[] {
  if (type === "heikin") {
    return heikin(candles).map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
  }
  if (type === "line" || type === "area" || type === "baseline") {
    return candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close }));
  }
  return candles.map((c) => ({
    time: c.time as UTCTimestamp,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }));
}

function addMainSeries(chart: IChartApi, type: ChartType): ISeriesApi<SeriesType> {
  const bull = "#16c784";
  const bear = "#ea3943";
  switch (type) {
    case "bars":
      return chart.addSeries(BarSeries, { upColor: bull, downColor: bear, thinBars: false });
    case "line":
      return chart.addSeries(LineSeries, { color: "#d4af37", lineWidth: 2 });
    case "area":
      return chart.addSeries(AreaSeries, {
        lineColor: "#d4af37",
        topColor: "rgba(212,175,55,0.28)",
        bottomColor: "rgba(212,175,55,0.02)",
        lineWidth: 2,
      });
    case "baseline":
      return chart.addSeries(BaselineSeries, {
        baseValue: { type: "price", price: 1 },
        topLineColor: bull,
        topFillColor1: "rgba(22,199,132,0.28)",
        topFillColor2: "rgba(22,199,132,0.05)",
        bottomLineColor: bear,
        bottomFillColor1: "rgba(234,57,67,0.05)",
        bottomFillColor2: "rgba(234,57,67,0.28)",
        lineWidth: 2,
      });
    case "hollow":
      return chart.addSeries(CandlestickSeries, {
        upColor: "transparent",
        downColor: bear,
        borderUpColor: bull,
        borderDownColor: bear,
        wickUpColor: bull,
        wickDownColor: bear,
      });
    default:
      return chart.addSeries(CandlestickSeries, {
        upColor: bull,
        downColor: bear,
        borderUpColor: bull,
        borderDownColor: bear,
        wickUpColor: "rgba(22,199,132,0.75)",
        wickDownColor: "rgba(234,57,67,0.75)",
      });
  }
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
  /** overlay indicator instances (legacy string keys ema20/ema50/sma50/bb20 still accepted) */
  indicators?: readonly (string | IndicatorInst)[];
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
  /** TV-style OHLC legend overlay on the plot area (top-left) */
  showLegend?: boolean;
  /** vertical drawing toolbar + drawing overlay (trend, text, measure, …) */
  showTools?: boolean;
  chartType?: ChartType;
  scaleMode?: ScaleMode;
  autoscale?: boolean;
  showWatermark?: boolean;
  showCountdown?: boolean;
}

type Tool = "cursor" | "crosshair" | "trend" | "draw" | "text" | "measure" | "path" | "note";

interface DrawPt {
  time: number;
  price: number;
}

type Drawing =
  | { id: number; type: "trend" | "measure" | "path" | "draw"; points: DrawPt[] }
  | { id: number; type: "text" | "note"; at: DrawPt; text: string };

const DRAW_TOOLS: { key: Tool; icon: LucideIcon; label: string }[] = [
  { key: "cursor", icon: MousePointer2, label: "Cursor" },
  { key: "crosshair", icon: Crosshair, label: "Crosshair" },
  { key: "trend", icon: TrendingUp, label: "Trend line" },
  { key: "draw", icon: PenLine, label: "Draw" },
  { key: "text", icon: Type, label: "Text" },
  { key: "measure", icon: Ruler, label: "Measure" },
  { key: "path", icon: Spline, label: "Path" },
  { key: "note", icon: StickyNote, label: "Note" },
];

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
  showLegend = false,
  showTools = false,
  chartType = "candles",
  scaleMode = "normal",
  autoscale = true,
  showWatermark = true,
  showCountdown = true,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onLastCandleRef = useRef(onLastCandle);
  const registerApiRef = useRef(registerApi);
  const candlesRef = useRef<CandlesResponse["candles"]>([]);
  const indStateRef = useRef<
    Map<string, { pane: IPaneApi<Time> | null; series: ISeriesApi<SeriesType>[] }>
  >(new Map());
  const indSrcRef = useRef<{ id: string; name: string; outputs: ComputedOutput[] }[]>([]);
  const indIdxRef = useRef<Map<number, number>>(new Map());
  const historyLoadingRef = useRef(false);
  const hasMoreHistoryRef = useRef(true);
  const historyGenRef = useRef(0);
  const chartTypeRef = useRef(chartType);
  const builtTypeRef = useRef(chartType);
  const wmRef = useRef<ITextWatermarkPluginApi<Time> | null>(null);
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

  // ---------------------------------------------- TV-style OHLC legend state
  const [lastLegend, setLastLegend] = useState<LastCandle | null>(null);
  const [hoverLegend, setHoverLegend] = useState<LastCandle | null>(null);
  const [indLatest, setIndLatest] = useState<IndEntry[] | null>(null);
  const [indHover, setIndHover] = useState<IndEntry[] | null>(null);
  const legendAtRef = useRef(0);
  const legendBufRef = useRef<LastCandle | null>(null);
  const hoverTimeRef = useRef<number | null>(null);

  const buildIndEntries = (idx: number): IndEntry[] | null => {
    const out: IndEntry[] = [];
    for (const s of indSrcRef.current) {
      const lines: IndEntryLine[] = [];
      for (const o of s.outputs) {
        const v = o.values[idx];
        if (v != null) lines.push({ label: o.label, color: o.color, value: v });
      }
      if (lines.length) out.push({ id: s.id, name: s.name, lines });
    }
    return out.length ? out : null;
  };

  // --------------------------------------------------- axis crosshair tags
  const priceTagRef = useRef<HTMLDivElement>(null);
  const timeTagRef = useRef<HTMLDivElement>(null);

  // -------------------------------------------------------- drawing state
  const [tool, setTool] = useState<Tool>("cursor");
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [pending, setPending] = useState<DrawPt[]>([]);
  const [hoverPt, setHoverPt] = useState<DrawPt | null>(null);
  const [drawTick, setDrawTick] = useState(0);
  const drawOverlayRef = useRef<HTMLDivElement>(null);
  const nextDrawIdRef = useRef(1);
  // chart handle as state (not a ref) so render-time drawing math is lint-clean
  const [api, setApi] = useState<ApiHandle | null>(null);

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
    // throttled legend refresh — WS ticks can be very frequent
    const now = performance.now();
    if (c && now - legendAtRef.current < 150) {
      legendBufRef.current = c;
      return;
    }
    legendAtRef.current = now;
    legendBufRef.current = null;
    setLastLegend(c);
    setDataGen((g) => g + 1);
  }, []);

  // flush the throttled legend buffer
  useEffect(() => {
    const id = window.setInterval(() => {
      const buf = legendBufRef.current;
      if (buf && performance.now() - legendAtRef.current >= 150) {
        legendBufRef.current = null;
        legendAtRef.current = performance.now();
        setLastLegend(buf);
        setDataGen((g) => g + 1);
      }
    }, 150);
    return () => window.clearInterval(id);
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
      rightPriceScale: {
        borderColor: "#232326",
        scaleMargins: { top: 0.08, bottom: 0.18 },
      },
      timeScale: {
        borderColor: "#232326",
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
      },
      autoSize: true,
      handleScroll: true,
      handleScale: true,
    });

    const candleSeries = addMainSeries(chart, chartTypeRef.current);

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "vol",
    });
    chart.priceScale("vol").applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    wmRef.current = createTextWatermark(chart.panes()[0], {
      visible: true,
      horzAlign: "center",
      vertAlign: "center",
      lines: [
        {
          color: "rgba(212,175,55,0.07)",
          text: "",
          fontSize: 44,
          fontFamily: "var(--font-geist-sans), system-ui",
          fontStyle: "600",
        },
        {
          color: "rgba(139,139,147,0.10)",
          text: "",
          fontSize: 18,
          fontFamily: "var(--font-geist-sans), system-ui",
          fontStyle: "",
        },
      ],
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    markersRef.current = createSeriesMarkers(candleSeries, []);
    registerApiRef.current?.({ chart, series: candleSeries });
    setApi({ chart, series: candleSeries });

    // TV-style crosshair: axis price/time tags + OHLC legend follows the bar
    const onCrossInfo = (param: MouseEventParams) => {
      const priceTag = priceTagRef.current;
      const timeTag = timeTagRef.current;
      const mainSeries = candleSeriesRef.current;
      const pt = param.point;
      if (priceTag && timeTag && mainSeries) {
        if (!pt || param.time == null) {
          priceTag.style.display = "none";
          timeTag.style.display = "none";
        } else {
          const price = mainSeries.coordinateToPrice(pt.y);
          if (price != null && pt.y >= 0 && pt.y <= el.clientHeight) {
            priceTag.textContent = fmtPrice(price);
            priceTag.style.top = `${Math.round(pt.y)}px`;
            priceTag.style.display = "block";
          } else {
            priceTag.style.display = "none";
          }
          const x = chart.timeScale().timeToCoordinate(param.time);
          if (x != null && x >= 0) {
            timeTag.textContent = fmtTime(param.time as number);
            timeTag.style.left = `${Math.round(x)}px`;
            timeTag.style.display = "block";
          } else {
            timeTag.style.display = "none";
          }
        }
      }
      // OHLC legend follows the hovered bar (only on bar crossings)
      const t = param.time != null ? (param.time as number) : null;
      if (t == null) {
        if (hoverTimeRef.current != null) {
          hoverTimeRef.current = null;
          setHoverLegend(null);
          setIndHover(null);
        }
        return;
      }
      if (hoverTimeRef.current === t) return;
      hoverTimeRef.current = t;
      const idx = indIdxRef.current.get(t);
      setIndHover(idx != null ? buildIndEntries(idx) : null);
      const data = mainSeries
        ? (param.seriesData.get(mainSeries) as
            | { open: number; high: number; low: number; close: number }
            | undefined)
        : undefined;
      if (!data) return;
      const vol = (param.seriesData.get(volumeSeries) as { value?: number } | undefined)
        ?.value;
      setHoverLegend({
        time: t,
        open: data.open,
        high: data.high,
        low: data.low,
        close: data.close,
        volume: vol,
      });
    };
    chart.subscribeCrosshairMove(onCrossInfo);

    return () => {
      chart.unsubscribeCrosshairMove(onCrossInfo);
      registerApiRef.current?.(null);
      setApi(null);
      indStateRef.current.clear();
      wmRef.current = null;
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      markersRef.current = null;
    };
  }, []);

  // ------------------------------------- chart type switch → rebuild series
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || builtTypeRef.current === chartType) return;
    builtTypeRef.current = chartType;
    chartTypeRef.current = chartType;
    const old = candleSeriesRef.current;
    if (old) {
      try {
        chart.removeSeries(old);
      } catch {
        /* already gone */
      }
    }
    const all = candlesRef.current;
    const s = addMainSeries(chart, chartType);
    candleSeriesRef.current = s;
    markersRef.current = createSeriesMarkers(s, []);
    priceLinesRef.current = [];
    const cursor = replayToRef.current;
    const shown = cursor != null ? all.filter((c) => c.time <= cursor) : all;
    s.setData(mainPoints(shown, chartType));
    if (chartType === "baseline" && all.length > 0) {
      try {
        s.applyOptions({ baseValue: { type: "price", price: all[0].close } });
      } catch {
        /* not a baseline series */
      }
    }
    registerApiRef.current?.({ chart, series: s });
    setApi({ chart, series: s });
  }, [chartType]);

  // ------------------------------------------------------- scale modes
  useEffect(() => {
    chartRef.current?.priceScale("right").applyOptions({
      mode:
        scaleMode === "log"
          ? PriceScaleMode.Logarithmic
          : scaleMode === "percent"
            ? PriceScaleMode.Percentage
            : PriceScaleMode.Normal,
    });
  }, [scaleMode]);

  useEffect(() => {
    chartRef.current?.priceScale("right").setAutoScale(autoscale);
  }, [autoscale]);

  // --------------------------------------------------------- watermark
  useEffect(() => {
    wmRef.current?.applyOptions({
      visible: showWatermark,
      lines: [
        {
          color: "rgba(212,175,55,0.07)",
          text: `${symbol} · ${market.toUpperCase()}`,
          fontSize: 44,
          fontFamily: "var(--font-geist-sans), system-ui",
          fontStyle: "600",
        },
        {
          color: "rgba(139,139,147,0.10)",
          text: timeframe,
          fontSize: 18,
          fontFamily: "var(--font-geist-sans), system-ui",
          fontStyle: "",
        },
      ],
    });
  }, [showWatermark, symbol, timeframe, market]);

  // ------------------------------------------------- indicator overlays
  // re-runs when instances change, candle data changes, or live ticks land
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const insts = normalizeIndicators(indicators).filter((i) => i.visible !== false);

    for (const [id, rec] of indStateRef.current) {
      if (insts.some((i) => i.id === id)) continue;
      for (const s of rec.series) {
        try {
          chart.removeSeries(s);
        } catch {
          /* already gone */
        }
      }
      if (rec.pane) {
        try {
          chart.removePane(rec.pane.paneIndex());
        } catch {
          /* already gone */
        }
      }
      indStateRef.current.delete(id);
    }

    const all = candlesRef.current;
    if (insts.length === 0 || all.length === 0) {
      indSrcRef.current = [];
      indIdxRef.current = new Map();
      setIndLatest(null);
      setIndHover(null);
      return;
    }

    const cursor = replayToRef.current;
    const shown = cursor != null ? all.filter((c) => c.time <= cursor) : all;
    const times = shown.map((c) => c.time as UTCTimestamp);

    const src: { id: string; name: string; outputs: ComputedOutput[] }[] = [];
    for (const inst of insts) {
      const outs = computeIndicator(inst, shown);
      let rec = indStateRef.current.get(inst.id);
      if (!rec) {
        const meta = indicatorMeta(inst.key);
        if (meta.kind === "oscillator") {
          const pane = chart.addPane();
          pane.setStretchFactor(0.35);
          rec = {
            pane,
            series: outs.map((o) =>
              o.kind === "histogram"
                ? pane.addSeries(HistogramSeries, {
                    priceLineVisible: false,
                    lastValueVisible: true,
                  })
                : pane.addSeries(LineSeries, {
                    priceLineVisible: false,
                    lastValueVisible: true,
                    crosshairMarkerVisible: false,
                  })
            ),
          };
        } else {
          rec = {
            pane: null,
            series: outs.map((o) =>
              chart.addSeries(LineSeries, {
                color: o.color,
                lineWidth: 1,
                priceLineVisible: false,
                lastValueVisible: false,
                crosshairMarkerVisible: false,
              })
            ),
          };
        }
        indStateRef.current.set(inst.id, rec);
      }
      const target = rec;
      outs.forEach((o, i) => {
        const s = target.series[i];
        if (!s) return;
        if (o.kind === "histogram") {
          const pts: { time: UTCTimestamp; value: number; color: string }[] = [];
          for (let j = 0; j < times.length; j++) {
            const v = o.values[j];
            if (v == null) continue;
            pts.push({ time: times[j], value: v, color: o.barColors?.[j] || o.color });
          }
          s.setData(pts);
        } else {
          const pts: { time: UTCTimestamp; value: number; color: string; lineWidth: number }[] = [];
          for (let j = 0; j < times.length; j++) {
            const v = o.values[j];
            if (v == null) continue;
            pts.push({
              time: times[j],
              value: v,
              color: o.barColors?.[j] || o.color,
              lineWidth: 1,
            });
          }
          s.setData(pts);
        }
      });
      src.push({ id: inst.id, name: instLabel(inst), outputs: outs });
    }

    indSrcRef.current = src;
    const idxMap = new Map<number, number>();
    for (let i = 0; i < shown.length; i++) idxMap.set(shown[i].time, i);
    indIdxRef.current = idxMap;

    setIndLatest(buildIndEntries(shown.length - 1));
    const ht = hoverTimeRef.current;
    if (ht != null) {
      const hi = idxMap.get(ht);
      setIndHover(hi != null ? buildIndEntries(hi) : null);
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
      cs.setData(mainPoints(shown, chartTypeRef.current));
      if (chartTypeRef.current === "baseline" && all.length > 0) {
        try {
          cs.applyOptions({ baseValue: { type: "price", price: all[0].close } });
        } catch {
          /* not a baseline series */
        }
      }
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

      cs.setData(mainPoints(merged, chartTypeRef.current));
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

  // ------------------------------------------- drawing: redraw on view change
  useEffect(() => {
    if (!showTools) return;
    const chart = chartRef.current;
    if (!chart) return;
    const h = () => setDrawTick((t) => t + 1);
    const ts = chart.timeScale();
    ts.subscribeVisibleTimeRangeChange(h);
    ts.subscribeVisibleLogicalRangeChange(h);
    return () => {
      ts.unsubscribeVisibleTimeRangeChange(h);
      ts.unsubscribeVisibleLogicalRangeChange(h);
    };
  }, [showTools]);

  // drawings only make sense for the current series
  useEffect(() => {
    setDrawings([]);
    setPending([]);
    setHoverPt(null);
    setTool("cursor");
  }, [symbol, timeframe]);

  // Esc cancels an in-progress drawing
  useEffect(() => {
    if (!showTools || pending.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector("[data-palette-overlay]")) return;
      setPending([]);
      setHoverPt(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showTools, pending.length]);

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
            const next =
              prev && prev.time === bucket
                ? {
                    time: bucket as UTCTimestamp,
                    open: prev.open,
                    high: Math.max(prev.high, q.last),
                    low: Math.min(prev.low, q.last),
                    close: q.last,
                    volume: prev.volume ?? 0,
                  }
                : {
                    time: bucket as UTCTimestamp,
                    open: q.last,
                    high: q.last,
                    low: q.last,
                    close: q.last,
                    volume: 0,
                  };
            const raw = candlesRef.current;
            const lastRaw = raw.length ? raw[raw.length - 1] : null;
            const rawOut = {
              time: bucket,
              open: next.open,
              high: next.high,
              low: next.low,
              close: next.close,
              volume: next.volume ?? 0,
            };
            if (lastRaw && lastRaw.time === bucket) raw[raw.length - 1] = rawOut;
            else if (!lastRaw || bucket > lastRaw.time) raw.push(rawOut);

            const type = chartTypeRef.current;
            if (type === "heikin") {
              const ha = heikin(raw);
              const lastHa = ha[ha.length - 1];
              if (lastHa) {
                cs.update({
                  time: lastHa.time as UTCTimestamp,
                  open: lastHa.open,
                  high: lastHa.high,
                  low: lastHa.low,
                  close: lastHa.close,
                });
              }
            } else if (type === "line" || type === "area" || type === "baseline") {
              cs.update({ time: next.time, value: next.close });
            } else {
              cs.update(next);
            }
            publishLast(next);
            vs?.update({
              time: bucket as UTCTimestamp,
              value: next.volume,
              color:
                next.close >= next.open
                  ? "rgba(22,199,132,0.35)"
                  : "rgba(234,57,67,0.35)",
            });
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
  }, [analysis, chartType]);

  // --------------------------------------------------------- staleness tick
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!showCountdown) return;
    const t = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(t);
  }, [showCountdown]);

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

  // ------------------------------------------------------- drawing helpers
  const toXY = (p: DrawPt): { x: number; y: number } | null => {
    if (!api) return null;
    const x = api.chart.timeScale().timeToCoordinate(p.time as UTCTimestamp);
    const y = api.series.priceToCoordinate(p.price);
    if (x == null || y == null) return null;
    return { x, y };
  };

  const fromPointer = (e: React.MouseEvent): DrawPt | null => {
    const el = drawOverlayRef.current;
    if (!el || !api) return null;
    const rect = el.getBoundingClientRect();
    const time = api.chart.timeScale().coordinateToTime(e.clientX - rect.left);
    const price = api.series.coordinateToPrice(e.clientY - rect.top);
    if (time == null || price == null) return null;
    return { time: time as number, price };
  };

  const finishTwo = (points: DrawPt[], type: "trend" | "measure") => {
    if (points.length < 2) return;
    setDrawings((d) => [...d, { id: nextDrawIdRef.current++, type, points }]);
    setPending([]);
  };

  const onOverlayClick = (e: React.MouseEvent) => {
    const pt = fromPointer(e);
    if (!pt) return;
    if (tool === "text" || tool === "note") {
      const text = window.prompt(tool === "text" ? "Label text" : "Note text");
      if (text) {
        setDrawings((d) => [
          ...d,
          { id: nextDrawIdRef.current++, type: tool, at: pt, text },
        ]);
      }
      setTool("cursor");
      return;
    }
    if (tool === "trend" || tool === "measure") {
      const next = [...pending, pt];
      if (next.length >= 2) finishTwo(next, tool);
      else setPending(next);
      return;
    }
    if (tool === "path" || tool === "draw") {
      const next = [...pending, pt];
      setPending(next);
      // click near the first point closes the shape
      if (next.length >= 3) {
        const a = toXY(next[0]);
        const b = toXY(pt);
        if (a && b && Math.hypot(a.x - b.x, a.y - b.y) < 12) {
          setDrawings((d) => [
            ...d,
            { id: nextDrawIdRef.current++, type: tool, points: next },
          ]);
          setPending([]);
        }
      }
    }
  };

  const onOverlayDown = (e: React.MouseEvent) => {
    if (tool !== "draw") return;
    const pt = fromPointer(e);
    if (!pt) return;
    setPending([pt]);
  };

  const onOverlayMove = (e: React.MouseEvent) => {
    if (tool !== "draw" && tool !== "path" && pending.length === 0) return;
    const pt = fromPointer(e);
    if (!pt) return;
    setHoverPt(pt);
    if (tool === "draw" && pending.length > 0) {
      const lastPt = pending[pending.length - 1];
      if (lastPt && lastPt.time !== pt.time) setPending((p) => [...p, pt]);
    }
  };

  const onOverlayUp = () => {
    if (tool !== "draw" || pending.length < 2) return;
    setDrawings((d) => [
      ...d,
      { id: nextDrawIdRef.current++, type: "draw", points: pending },
    ]);
    setPending([]);
  };

  const drawingActive = tool !== "cursor" && tool !== "crosshair";

  const renderPoly = (pts: DrawPt[], color: string, dashed = false) => {
    const coords = pts.map(toXY).filter((c): c is { x: number; y: number } => c !== null);
    if (coords.length < 2) return null;
    const d = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ");
    return (
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeDasharray={dashed ? "6 4" : undefined}
        vectorEffect="non-scaling-stroke"
      />
    );
  };

  const renderDrawing = (dr: Drawing) => {
    if (dr.type === "text" || dr.type === "note") {
      const xy = toXY(dr.at);
      if (!xy) return null;
      if (dr.type === "text") {
        return (
          <text
            key={dr.id}
            x={xy.x}
            y={xy.y}
            fill="#e8e8ec"
            fontSize={11}
            fontFamily="var(--font-geist-sans), system-ui"
          >
            {dr.text}
          </text>
        );
      }
      return (
        <g key={dr.id}>
          <rect
            x={xy.x}
            y={xy.y - 36}
            width={140}
            height={36}
            rx={4}
            fill="rgba(212,175,55,0.15)"
            stroke="#d4af37"
            strokeWidth={1}
          />
          <text x={xy.x + 6} y={xy.y - 14} fill="#e8e8ec" fontSize={10}>
            {dr.text.slice(0, 28)}
          </text>
        </g>
      );
    }
    if (dr.type === "measure") {
      if (dr.points.length < 2) return null;
      const a = dr.points[0];
      const b = dr.points[1];
      if (!a || !b) return null;
      const xy = toXY(a);
      const pct = a.price ? ((b.price - a.price) / a.price) * 100 : 0;
      const bars = Math.max(1, Math.round(Math.abs(b.time - a.time)));
      return (
        <g key={dr.id}>
          {renderPoly(dr.points, "#d4af37", true)}
          {xy && (
            <text x={xy.x + 8} y={xy.y - 8} fill="#d4af37" fontSize={11} fontWeight={600}>
              {pct >= 0 ? "+" : ""}
              {pct.toFixed(2)}% · {bars}
            </text>
          )}
        </g>
      );
    }
    const color = dr.type === "trend" ? "#2196f3" : "rgba(212,175,55,0.9)";
    if (!("points" in dr)) return null;
    return <g key={dr.id}>{renderPoly(dr.points, color)}</g>;
  };

  const previewPts = hoverPt ? [...pending, hoverPt] : pending;
  const legendBar = hoverLegend ?? lastLegend;
  const legendChange = legendBar && legendBar.open ? legendBar.close - legendBar.open : 0;
  const legendPct = legendBar && legendBar.open ? (legendChange / legendBar.open) * 100 : 0;
  const legendUp = legendChange >= 0;
  const countdownSec =
    showCountdown && replayTo == null && lastLegend
      ? Math.max(0, lastLegend.time + timeframeSeconds(timeframe) - nowSec)
      : null;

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

        {/* TV-style OHLC + indicator legend */}
        {showLegend && (
          <div
            className={`pointer-events-none absolute top-1.5 z-10 flex flex-col gap-0.5 text-[11px] ${
              showTools ? "left-10" : "left-2"
            }`}
          >
            {hideHeader && (
              <span className="font-medium text-text">
                {symbol}{" "}
                <span className="text-muted">
                  {market} · {timeframe}
                </span>
              </span>
            )}
            {legendBar && (
              <span className="flex gap-2 font-mono tabular-nums text-muted">
                <span>O {fmtPrice(legendBar.open)}</span>
                <span>H {fmtPrice(legendBar.high)}</span>
                <span>L {fmtPrice(legendBar.low)}</span>
                <span className={legendUp ? "text-bull" : "text-bear"}>
                  C {fmtPrice(legendBar.close)} {legendUp ? "+" : "−"}
                  {fmtPrice(Math.abs(legendChange))} ({legendUp ? "+" : "−"}
                  {Math.abs(legendPct).toFixed(2)}%)
                </span>
                {legendBar.volume != null && (
                  <span>Vol {fmtCompact(legendBar.volume)}</span>
                )}
                {countdownSec != null && (
                  <span
                    className="text-gold"
                    title="Time until the current bar closes"
                  >
                    {fmtCountdown(countdownSec)}
                  </span>
                )}
              </span>
            )}
            {(indHover ?? indLatest)?.map((entry) => (
              <span key={entry.id} className="flex gap-2 font-mono tabular-nums">
                <span className="text-muted">{entry.name}</span>
                {entry.lines.map((l) => (
                  <span key={l.label} style={{ color: l.color }}>
                    {l.label} {fmtIndVal(l.value)}
                  </span>
                ))}
              </span>
            ))}
          </div>
        )}

        {/* crosshair axis tags (TradingView-style price + time labels) */}
        <div
          ref={priceTagRef}
          style={{ display: "none" }}
          className="pointer-events-none absolute right-0 top-0 z-10 -translate-y-1/2 rounded-l bg-gold px-1 py-0.5 font-mono text-[10px] font-semibold text-black"
        />
        <div
          ref={timeTagRef}
          style={{ display: "none" }}
          className="pointer-events-none absolute bottom-0 left-0 z-10 -translate-x-1/2 rounded-t bg-gold px-1 py-0.5 font-mono text-[10px] font-semibold text-black"
        />

        {/* drawing toolbar */}
        {showTools && (
          <div className="absolute left-2 top-2 z-20 flex flex-col gap-0.5 rounded-lg border border-border bg-panel/90 p-1 backdrop-blur">
            {DRAW_TOOLS.map(({ key, icon: Icon, label }) => (
              <button
                key={key}
                type="button"
                title={label}
                onClick={() => {
                  setTool(key);
                  setPending([]);
                  setHoverPt(null);
                }}
                className={`rounded p-1.5 transition-colors ${
                  tool === key
                    ? "bg-gold/20 text-gold"
                    : "text-muted/80 hover:bg-panel-2 hover:text-text"
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            ))}
            <button
              type="button"
              title="Undo"
              disabled={drawings.length === 0 && pending.length === 0}
              onClick={() => {
                if (pending.length > 0) {
                  setPending([]);
                  setHoverPt(null);
                } else {
                  setDrawings((d) => d.slice(0, -1));
                }
              }}
              className="rounded p-1.5 text-muted/80 transition-colors hover:bg-panel-2 hover:text-text disabled:opacity-30"
            >
              <Undo2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        )}

        {/* drawings */}
        {showTools && (
          <svg
            key={drawTick}
            className="pointer-events-none absolute inset-0 z-[5] h-full w-full"
            aria-hidden
          >
            {drawings.map(renderDrawing)}
            {previewPts.length >= 1 && hoverPt && renderPoly(previewPts, "#d4af37", true)}
          </svg>
        )}
        {showTools && drawingActive && (
          <div
            ref={drawOverlayRef}
            className="absolute inset-0 z-[6]"
            style={{ cursor: "crosshair" }}
            onClick={onOverlayClick}
            onMouseMove={onOverlayMove}
            onMouseDown={onOverlayDown}
            onMouseUp={onOverlayUp}
            onMouseLeave={() => {
              setHoverPt(null);
              if (tool === "draw" && pending.length >= 2) {
                setDrawings((d) => [
                  ...d,
                  { id: nextDrawIdRef.current++, type: "draw", points: pending },
                ]);
                setPending([]);
              }
            }}
          />
        )}

        {status.loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-panel/70 text-sm text-muted">
            Loading {symbol} · {timeframe}…
          </div>
        )}
        {!status.loading && historyLoading && (
          <div className="pointer-events-none absolute right-2 top-2 z-10 rounded border border-border bg-panel/90 px-2 py-1 text-[10px] text-muted">
            Loading history…
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(PriceChart);
