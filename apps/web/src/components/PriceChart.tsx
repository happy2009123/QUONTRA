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
  AlignJustify,
  ArrowDown,
  ArrowUp,
  Brush,
  CalendarRange,
  Camera,
  Circle,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Highlighter,
  Layers,
  List,
  ListOrdered,
  Lock,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  MoreVertical,
  MoveRight,
  Pencil,
  Redo2,
  RotateCcw,
  Ruler,
  Square,
  Spline,
  StickyNote,
  Tag,
  Trash2,
  TrendingUp,
  Triangle,
  Type,
  Undo2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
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
  /** controlled drawings (parents persist per workspace); omitted = fully local */
  initialDrawings?: Drawing[];
  onDrawingsChange?: (d: Drawing[]) => void;
  /** magnet snap mode: 0 off, 1 normal (8px), 2 strong (16px) — controlled when provided */
  magnet?: 0 | 1 | 2;
  onMagnetChange?: (v: 0 | 1 | 2) => void;
  /** active alerts for this symbol → rendered as dashed price lines */
  alerts?: { id: string; price: number; condition: "above" | "below" }[];
  /** right-click "create alert" handler — enables the chart context menu */
  onRequestAlert?: (price: number, condition: "above" | "below") => void;
  /** remove an alert from the context menu (nearby active alert) */
  onRemoveAlert?: (id: string) => void;
}

export type Tool =
  | "cursor"
  | "crosshair"
  | "trend"
  | "ray"
  | "hline"
  | "vline"
  | "infoline"
  | "channel"
  | "arrowup"
  | "arrowdown"
  | "fib"
  | "fibext"
  | "rect"
  | "triangle"
  | "ellipse"
  | "brush"
  | "highlight"
  | "path"
  | "text"
  | "label"
  | "note"
  | "daterange"
  | "measure";

export interface DrawPt {
  time: number;
  price: number;
}

export interface Drawing {
  id: number;
  type: Exclude<Tool, "cursor" | "crosshair">;
  points: DrawPt[];
  text?: string;
  color?: string;
  width?: number;
  hidden?: boolean;
  /** locked drawings select but cannot be dragged / resized */
  locked?: boolean;
}

interface ToolMeta {
  label: string;
  icon: LucideIcon;
  /** clicks needed to finish, freehand drag, or multi-point path */
  clicks: number | "freehand" | "path";
  group: string;
}

const TOOL_META: Record<Tool, ToolMeta> = {
  cursor: { label: "Select / edit", icon: MousePointer2, clicks: 0, group: "Select" },
  crosshair: { label: "Crosshair", icon: Crosshair, clicks: 0, group: "Select" },
  trend: { label: "Trend line", icon: TrendingUp, clicks: 2, group: "Lines" },
  ray: { label: "Ray", icon: MoveRight, clicks: 2, group: "Lines" },
  hline: { label: "Horizontal line", icon: Minus, clicks: 1, group: "Lines" },
  vline: { label: "Vertical line", icon: MoreVertical, clicks: 1, group: "Lines" },
  infoline: { label: "Info line", icon: X, clicks: 2, group: "Lines" },
  channel: { label: "Trend channel", icon: AlignJustify, clicks: 2, group: "Lines" },
  arrowup: { label: "Arrow up", icon: ArrowUp, clicks: 2, group: "Arrows" },
  arrowdown: { label: "Arrow down", icon: ArrowDown, clicks: 2, group: "Arrows" },
  fib: { label: "Fib retracement", icon: ListOrdered, clicks: 2, group: "Fib" },
  fibext: { label: "Fib extension", icon: List, clicks: 3, group: "Fib" },
  rect: { label: "Rectangle", icon: Square, clicks: 2, group: "Shapes" },
  triangle: { label: "Triangle", icon: Triangle, clicks: 3, group: "Shapes" },
  ellipse: { label: "Ellipse", icon: Circle, clicks: 2, group: "Shapes" },
  brush: { label: "Brush", icon: Brush, clicks: "freehand", group: "Brushes" },
  highlight: { label: "Highlighter", icon: Highlighter, clicks: "freehand", group: "Brushes" },
  path: { label: "Path", icon: Spline, clicks: "path", group: "Brushes" },
  text: { label: "Text", icon: Type, clicks: 1, group: "Text" },
  label: { label: "Price label", icon: Tag, clicks: 1, group: "Text" },
  note: { label: "Note", icon: StickyNote, clicks: 1, group: "Text" },
  daterange: { label: "Date range", icon: CalendarRange, clicks: 2, group: "Measure" },
  measure: { label: "Measure", icon: Ruler, clicks: 2, group: "Measure" },
};

const TOOL_ORDER: Tool[] = [
  "cursor",
  "crosshair",
  "trend",
  "ray",
  "hline",
  "vline",
  "infoline",
  "channel",
  "arrowup",
  "arrowdown",
  "fib",
  "fibext",
  "rect",
  "triangle",
  "ellipse",
  "brush",
  "highlight",
  "path",
  "text",
  "label",
  "note",
  "measure",
  "daterange",
];

/** swatches + widths offered by the selected-drawing style bar */
const STYLE_COLORS = ["#d4af37", "#16c784", "#ea3943", "#2196f3", "#e8e8ec"];
const STYLE_WIDTHS = [1, 2, 3];

export interface ChartStatus {
  loading: boolean;
  error: string | null;
  source: string | null;
  lastUpdateMs: number | null;
  stale: boolean;
  wsConnected: boolean;
  candleCount: number;
}

/** shallow content equality — avoids echo re-renders between chart and parent */
export function sameDrawings(a: Drawing[], b: Drawing[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((d, i) => {
    const o = b[i];
    return (
      d.id === o.id &&
      d.type === o.type &&
      d.text === o.text &&
      d.color === o.color &&
      d.width === o.width &&
      d.hidden === o.hidden &&
      d.locked === o.locked &&
      d.points.length === o.points.length &&
      d.points.every((p, j) => p.time === o.points[j].time && p.price === o.points[j].price)
    );
  });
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
  initialDrawings,
  onDrawingsChange,
  magnet,
  onMagnetChange,
  alerts,
  onRequestAlert,
  onRemoveAlert,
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
  const [selId, setSelId] = useState<number | null>(null);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const [treeOpen, setTreeOpen] = useState(false);
  const [magnetLocal, setMagnetLocal] = useState<0 | 1 | 2>(0);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    price: number;
  } | null>(null);
  /** right-click menu for a drawing (TV-style: style / lock / clone / alert) */
  const [drawMenu, setDrawMenu] = useState<{ x: number; y: number; id: number } | null>(null);
  const drawOverlayRef = useRef<HTMLDivElement>(null);
  const nextDrawIdRef = useRef(1);
  const histRef = useRef<Drawing[][]>([]);
  const redoRef = useRef<Drawing[][]>([]);
  const [histLen, setHistLen] = useState(0);
  const [redoLen, setRedoLen] = useState(0);
  const drawingsRef = useRef<Drawing[]>([]);
  const dragRef = useRef<{
    mode: "move" | "anchor";
    anchorIdx: number;
    startPts: DrawPt[];
    startPointer: DrawPt;
    pushed: boolean;
    id: number;
  } | null>(null);
  const selIdRef = useRef<number | null>(null);
  const hoverIdRef = useRef<number | null>(null);
  /** Ctrl+C / Ctrl+V clipboard for drawings */
  const clipboardRef = useRef<Drawing | null>(null);
  /** last color/width used per tool (TradingView-style memory) */
  const lastStyleRef = useRef<Partial<Record<Drawing["type"], { color?: string; width?: number }>>>({});
  /** press-drag-release draw (TradingView-style) for 2-click tools */
  const dragDrawRef = useRef<{ start: DrawPt; base: DrawPt[]; moved: boolean } | null>(null);
  const lastPathRef = useRef<{ t: number; pt: DrawPt } | null>(null);
  const setHover = (id: number | null) => {
    if (hoverIdRef.current === id) return;
    hoverIdRef.current = id;
    setHoverId(id);
  };
  const onDrawingsChangeRef = useRef(onDrawingsChange);
  /** 0 = off, 1 = normal snap, 2 = strong snap (TV-style tri-state) */
  const magnetOn = magnet ?? magnetLocal;
  const setMagnet = (v: 0 | 1 | 2) => {
    if (onMagnetChange) onMagnetChange(v);
    else setMagnetLocal(v);
  };
  // chart handle as state (not a ref) so render-time drawing math is lint-clean
  const [api, setApi] = useState<ApiHandle | null>(null);

  const pushHistory = (snapshot: Drawing[]) => {
    histRef.current.push(snapshot);
    if (histRef.current.length > 60) histRef.current.shift();
    redoRef.current = [];
    setHistLen(histRef.current.length);
    setRedoLen(0);
  };
  const undo = () => {
    const h = histRef.current;
    if (h.length === 0) return;
    redoRef.current.push(drawingsRef.current);
    const prev = h.pop() as Drawing[];
    drawingsRef.current = prev;
    setDrawings(prev);
    setSelId(null);
    setHistLen(h.length);
    setRedoLen(redoRef.current.length);
  };
  const redo = () => {
    const r = redoRef.current;
    if (r.length === 0) return;
    histRef.current.push(drawingsRef.current);
    const next = r.pop() as Drawing[];
    drawingsRef.current = next;
    setDrawings(next);
    setSelId(null);
    setHistLen(histRef.current.length);
    setRedoLen(r.length);
  };

  const updateDrawing = (id: number, patch: Partial<Drawing>) => {
    pushHistory(drawingsRef.current);
    // remember style edits per tool — next drawing of that type inherits them
    const cur = drawingsRef.current.find((x) => x.id === id);
    if (cur && (patch.color != null || patch.width != null)) {
      lastStyleRef.current[cur.type] = {
        color: patch.color ?? lastStyleRef.current[cur.type]?.color,
        width: patch.width ?? lastStyleRef.current[cur.type]?.width,
      };
    }
    setDrawings((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  };
  const deleteDrawing = (id: number) => {
    pushHistory(drawingsRef.current);
    setDrawings((list) => list.filter((x) => x.id !== id));
    if (selId === id) setSelId(null);
  };
  /** duplicate a drawing (context-menu Clone / Ctrl+V) with a small offset */
  const pasteDrawing = (src: Drawing) => {
    pushHistory(drawingsRef.current);
    const dr: Drawing = {
      ...src,
      id: nextDrawIdRef.current++,
      points: src.points.map((p) => ({ time: p.time + 600, price: p.price * 1.01 })),
    };
    const next = [...drawingsRef.current, dr];
    drawingsRef.current = next;
    setDrawings(next);
    setSelId(dr.id);
  };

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
  const [atEdge, setAtEdge] = useState(true);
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
            // clamp so the tag never escapes the plot into a neighbor pane
            const half = timeTag.offsetWidth / 2 || 52;
            const clamped = Math.max(
              half,
              Math.min(x, Math.max(half, el.clientWidth - half)),
            );
            timeTag.style.left = `${Math.round(clamped)}px`;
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
          setAtEdge(true);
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

  // TV-style "go to realtime": show a jump button when scrolled away from the live edge
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const ts = chart.timeScale();
    const handler = (range: LogicalRange | null) => {
      if (!range) return;
      const dataLen = candlesRef.current.length;
      if (dataLen === 0) return;
      setAtEdge(range.to >= dataLen - 1);
    };
    ts.subscribeVisibleLogicalRangeChange(handler);
    return () => ts.unsubscribeVisibleLogicalRangeChange(handler);
  }, []);

  // ------------------------------------------- drawing: redraw on view change
  useEffect(() => {
    if (!showTools) return;
    const chart = chartRef.current;
    if (!chart) return;
    // coalesce pan/zoom ticks to one render per frame (both subscriptions fire)
    let raf = 0;
    const h = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setDrawTick((t) => t + 1);
      });
    };
    const ts = chart.timeScale();
    ts.subscribeVisibleTimeRangeChange(h);
    ts.subscribeVisibleLogicalRangeChange(h);
    return () => {
      ts.unsubscribeVisibleTimeRangeChange(h);
      ts.unsubscribeVisibleLogicalRangeChange(h);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [showTools]);

  // drawings only make sense for the current series
  useEffect(() => {
    setDrawings([]);
    setPending([]);
    setHoverPt(null);
    setSelId(null);
    setTool("cursor");
    setHover(null);
    dragDrawRef.current = null;
    lastPathRef.current = null;
    histRef.current = [];
    redoRef.current = [];
    setHistLen(0);
    setRedoLen(0);
  }, [symbol, timeframe]);

  // controlled drawings: adopt parent state (workspace restore / symbol switch)
  useEffect(() => {
    if (!initialDrawings) return;
    setDrawings((prev) => (sameDrawings(prev, initialDrawings) ? prev : initialDrawings));
  }, [initialDrawings]);

  // lift every local drawing change to the parent for persistence
  useEffect(() => {
    onDrawingsChangeRef.current = onDrawingsChange;
  }, [onDrawingsChange]);
  useEffect(() => {
    // coalesce rapid drag updates to one parent sync per frame
    const raf = requestAnimationFrame(() => onDrawingsChangeRef.current?.(drawings));
    return () => cancelAnimationFrame(raf);
  }, [drawings]);

  // keep a render-fresh mirror for window-level drag handlers
  useEffect(() => {
    drawingsRef.current = drawings;
  }, [drawings]);
  useEffect(() => {
    selIdRef.current = selId;
  }, [selId]);

  // ------------------------------------------- drawing keyboard: esc/del/undo
  useEffect(() => {
    if (!showTools) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)
      )
        return;
      if (document.querySelector("[data-palette-overlay]")) return;
      if (e.key === "Escape") {
        setPending([]);
        setHoverPt(null);
        setSelId(null);
        setTool("cursor");
        setDrawMenu(null);
        dragDrawRef.current = null;
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selIdRef.current != null) {
        e.preventDefault();
        const id = selIdRef.current;
        pushHistory(drawingsRef.current);
        setDrawings((d) => d.filter((x) => x.id !== id));
        setSelId(null);
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "c" && selIdRef.current != null) {
        const src = drawingsRef.current.find((d) => d.id === selIdRef.current);
        if (src) clipboardRef.current = src;
        return;
      }
      if (mod && e.key.toLowerCase() === "v" && clipboardRef.current) {
        e.preventDefault();
        pasteDrawing(clipboardRef.current);
        return;
      }
      if (mod && e.key.toLowerCase() === "z" && e.shiftKey) {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showTools]);

  // plot-area size (full-width lines, tags, ray extensions)
  useEffect(() => {
    if (!showTools) return;
    const el = drawOverlayRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [showTools]);

  // clear stale hover whenever the tool changes
  useEffect(() => {
    setHover(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);

  // pointer cursor while hovering (cursor tool) + wheel zoom must keep working
  // while a drawing tool is active: forward wheel events to the chart element
  useEffect(() => {
    const el = chartRef.current?.chartElement();
    if (el) el.style.cursor = hoverId != null && tool === "cursor" ? "pointer" : "";
    return () => {
      if (el) el.style.cursor = "";
    };
  }, [hoverId, tool]);

  useEffect(() => {
    if (!showTools) return;
    const el = drawOverlayRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const chartEl = chartRef.current?.chartElement();
      if (!chartEl) return;
      e.preventDefault();
      e.stopPropagation();
      chartEl.dispatchEvent(new WheelEvent("wheel", e));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [showTools]);

  // close context menus on outside click / Esc
  useEffect(() => {
    if (!ctxMenu && !drawMenu) return;
    const close = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest("[data-ctx-menu]")) return;
      setCtxMenu(null);
      setDrawMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCtxMenu(null);
        setDrawMenu(null);
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [ctxMenu, drawMenu]);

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

  /** zoom the time axis around its center (factor < 1 zooms in) */
  const zoomBy = (factor: number) => {
    const chart = chartRef.current;
    if (!chart) return;
    const ts = chart.timeScale();
    const r = ts.getVisibleLogicalRange();
    if (!r) return;
    const span = Math.max(10, (r.to - r.from) * factor);
    const center = (r.to + r.from) / 2;
    ts.setVisibleLogicalRange({ from: center - span / 2, to: center + span / 2 });
  };

  const resetView = () => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.timeScale().fitContent();
    chart.priceScale("right").setAutoScale(true);
  };

  const takeScreenshot = () => {
    const chart = chartRef.current;
    if (!chart) return;
    try {
      const canvas = chart.takeScreenshot();
      const a = document.createElement("a");
      a.href = canvas.toDataURL("image/png");
      a.download = `QUONTRA-${symbol}-${timeframe}.png`;
      a.click();
    } catch {
      /* screenshot unavailable in this state */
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

  const fromMouseEvent = (e: { clientX: number; clientY: number }): DrawPt | null => {
    const el = drawOverlayRef.current;
    if (!el || !api) return null;
    const rect = el.getBoundingClientRect();
    const time = api.chart.timeScale().coordinateToTime(e.clientX - rect.left);
    const price = api.series.coordinateToPrice(e.clientY - rect.top);
    if (time == null || price == null) return null;
    return { time: time as number, price };
  };

  const fromPointer = (e: React.MouseEvent): DrawPt | null => fromMouseEvent(e);

  /** snap to the nearest candle OHLC when the pointer is within 8px (magnet) */
  const snapPt = (pt: DrawPt, radius: number): DrawPt => {
    const candles = candlesRef.current;
    if (!candles.length || !api) return pt;
    const tf = timeframeSeconds(timeframe);
    let i = Math.round((pt.time - candles[0].time) / tf);
    i = Math.max(0, Math.min(candles.length - 1, i));
    let cand: CandlesResponse["candles"][number] | null = null;
    let bestDt = Infinity;
    for (let k = Math.max(0, i - 2); k <= Math.min(candles.length - 1, i + 2); k++) {
      const dt = Math.abs(candles[k].time - pt.time);
      if (dt < bestDt) {
        bestDt = dt;
        cand = candles[k];
      }
    }
    if (!cand || bestDt > tf * 0.6) return pt;
    const y0 = api.series.priceToCoordinate(pt.price);
    if (y0 == null) return pt;
    let bp = pt.price;
    let bd = radius;
    for (const c of [cand.open, cand.high, cand.low, cand.close]) {
      const y = api.series.priceToCoordinate(c);
      if (y == null) continue;
      const d = Math.abs(y - y0);
      if (d < bd) {
        bd = d;
        bp = c;
      }
    }
    if (bd >= radius) return pt;
    return { time: cand.time, price: bp };
  };

  const applySnap = (pt: DrawPt): DrawPt =>
    magnetOn > 0 ? snapPt(pt, magnetOn === 2 ? 16 : 8) : pt;

  const commitDrawing = (type: Drawing["type"], points: DrawPt[], text?: string) => {
    pushHistory(drawingsRef.current);
    const dr: Drawing = { id: nextDrawIdRef.current++, type, points };
    if (text != null) dr.text = text;
    const st = lastStyleRef.current[type];
    if (st?.color) dr.color = st.color;
    if (st?.width) dr.width = st.width;
    const next = [...drawingsRef.current, dr];
    drawingsRef.current = next;
    setDrawings(next);
    setSelId(dr.id);
    setPending([]);
    setHoverPt(null);
    // TradingView keeps the tool active after drawing (Esc / cursor icon exits)
  };

  const distToSeg = (
    px: number,
    py: number,
    ax: number,
    ay: number,
    bx: number,
    by: number,
  ): number => {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return Math.hypot(px - ax, py - ay);
    let t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };

  const hitTest = (
    x: number,
    y: number,
  ): { id: number; kind: "anchor" | "body"; idx: number } | null => {
    if (!api) return null;
    const list = drawingsRef.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const dr = list[i];
      if (dr.hidden) continue;
      const xys = dr.points.map(toXY);
      for (let a = 0; a < xys.length; a++) {
        const c = xys[a];
        if (c && Math.hypot(c.x - x, c.y - y) <= 7) {
          return { id: dr.id, kind: "anchor", idx: a };
        }
      }
      if (bodyHit(dr, xys, x, y)) return { id: dr.id, kind: "body", idx: -1 };
    }
    return null;
  };

  const bodyHit = (
    dr: Drawing,
    xys: ({ x: number; y: number } | null)[],
    x: number,
    y: number,
  ): boolean => {
    const pts = xys.filter((c): c is { x: number; y: number } => c !== null);
    if (pts.length < 1) return false;
    const segsBetween = (a: number, b: number): number => {
      const p1 = xys[a];
      const p2 = xys[b];
      if (!p1 || !p2) return Infinity;
      return distToSeg(x, y, p1.x, p1.y, p2.x, p2.y);
    };
    switch (dr.type) {
      case "hline":
        return Math.abs(y - pts[0].y) <= 5;
      case "vline":
        return Math.abs(x - pts[0].x) <= 5;
      case "rect":
      case "daterange": {
        for (let i = 0; i < xys.length; i++) {
          if (segsBetween(i, (i + 1) % xys.length) <= 6) return true;
        }
        if (pts.length >= 2) {
          const xs = pts.map((c) => c.x);
          const ys = pts.map((c) => c.y);
          const x0 = Math.min(...xs);
          const x1 = Math.max(...xs);
          const y0 = Math.min(...ys);
          const y1 = Math.max(...ys);
          if (x >= x0 && x <= x1 && y >= y0 && y <= y1) return true;
        }
        return false;
      }
      case "triangle": {
        for (let i = 0; i < 3; i++) if (segsBetween(i, (i + 1) % 3) <= 6) return true;
        if (pts.length >= 3) {
          // ray-casting point-in-polygon (3 vertices)
          let inside = false;
          for (let i = 0, j = 2; i < 3; j = i++) {
            const xi = pts[i].x;
            const yi = pts[i].y;
            const xj = pts[j].x;
            const yj = pts[j].y;
            if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
              inside = !inside;
            }
          }
          if (inside) return true;
        }
        return false;
      }
      case "ellipse": {
        if (xys.length < 2 || !xys[0] || !xys[1]) return false;
        const cx = (xys[0].x + xys[1].x) / 2;
        const cy = (xys[0].y + xys[1].y) / 2;
        const rx = Math.abs(xys[1].x - xys[0].x) / 2;
        const ry = Math.abs(xys[1].y - xys[0].y) / 2;
        if (rx < 4 || ry < 4) return false;
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        // inside or on the ellipse (TV selects the whole body)
        return nx * nx + ny * ny <= 1;
      }
      case "ray":
      case "infoline": {
        if (xys.length < 2 || !xys[0] || !xys[1]) return false;
        const ln = extendedLine(xys[0], xys[1], dr.type === "ray" ? "right" : "both");
        if (ln) return distToSeg(x, y, ln.x1, ln.y1, ln.x2, ln.y2) <= 6;
        return distToSeg(x, y, xys[0].x, xys[0].y, xys[1].x, xys[1].y) <= 6;
      }
      case "channel": {
        if (xys.length < 3 || !xys[0] || !xys[1] || !xys[2]) return false;
        const a2 = { x: xys[0].x, y: xys[0].y + (xys[2].y - xys[1].y) };
        const l1 = extendedLine(xys[0], xys[1], "right");
        const l2 = extendedLine(a2, xys[2], "right");
        const d1 = l1
          ? distToSeg(x, y, l1.x1, l1.y1, l1.x2, l1.y2)
          : distToSeg(x, y, xys[0].x, xys[0].y, xys[1].x, xys[1].y);
        const d2 = l2
          ? distToSeg(x, y, l2.x1, l2.y1, l2.x2, l2.y2)
          : distToSeg(x, y, a2.x, a2.y, xys[2].x, xys[2].y);
        return Math.min(d1, d2) <= 6;
      }
      case "fib":
      case "fibext": {
        if (xys.length < 2 || !xys[0] || !xys[1]) return false;
        const a = dr.points[0];
        const b = dr.points[1];
        const xa = xys[0].x;
        const xb = xys[1].x;
        const left = Math.min(xa, xb) - 40;
        const right = Math.max(xa, xb) + 120;
        if (x < left - 10 || x > right + 10) return false;
        const levels =
          dr.type === "fib" ? [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] : [0, 0.382, 0.5, 0.618, 1, 1.272, 1.618];
        for (const k of levels) {
          const price =
            dr.type === "fib"
              ? a.price + (b.price - a.price) * k
              : (dr.points[2]?.price ?? b.price) + (b.price - a.price) * k;
          const yLvl = api?.series.priceToCoordinate(price);
          if (yLvl != null && Math.abs(y - yLvl) <= 5) return true;
        }
        return false;
      }
      case "text":
      case "label":
      case "note": {
        const p = pts[0];
        const w = dr.type === "note" ? 140 : dr.type === "label" ? 90 : Math.max(40, (dr.text?.length ?? 4) * 7);
        const h = dr.type === "note" ? 36 : 18;
        const top = dr.type === "note" ? p.y - 36 : p.y - 9;
        return x >= p.x - 4 && x <= p.x + w + 4 && y >= top - 4 && y <= top + h + 4;
      }
      default: {
        for (let i = 0; i + 1 < xys.length; i++) {
          if (segsBetween(i, i + 1) <= 6) return true;
        }
        return false;
      }
    }
  };

  const editPoints = (dr: Drawing, d: typeof dragRef.current, ptr: DrawPt): DrawPt[] => {
    if (!d) return dr.points;
    if (d.mode === "anchor") {
      const pts = d.startPts.map((p) => ({ ...p }));
      if (dr.type === "rect" && pts.length === 4) {
        const f = pts[(d.anchorIdx + 2) % 4];
        const t0 = Math.min(ptr.time, f.time);
        const t1 = Math.max(ptr.time, f.time);
        const p0 = Math.min(ptr.price, f.price);
        const p1 = Math.max(ptr.price, f.price);
        return [
          { time: t0, price: p1 },
          { time: t1, price: p1 },
          { time: t1, price: p0 },
          { time: t0, price: p0 },
        ];
      }
      if (dr.type === "ellipse" && pts.length === 2) {
        const f = pts[(d.anchorIdx + 1) % 2];
        const t0 = Math.min(ptr.time, f.time);
        const t1 = Math.max(ptr.time, f.time);
        const p0 = Math.min(ptr.price, f.price);
        const p1 = Math.max(ptr.price, f.price);
        return [
          { time: t0, price: p1 },
          { time: t1, price: p0 },
        ];
      }
      pts[d.anchorIdx] = ptr;
      return pts;
    }
    const dT = ptr.time - d.startPointer.time;
    const dP = ptr.price - d.startPointer.price;
    return d.startPts.map((p) => ({ time: p.time + dT, price: p.price + dP }));
  };

  const drawingActive = tool !== "cursor" && tool !== "crosshair";

  /** Edit-text action used by the drawing context menu (named so the handler stays pure for lint) */
  const editDrawingText = (dr: Drawing) => {
    const t = window.prompt("Edit text", dr.text ?? "");
    if (t != null) updateDrawing(dr.id, { text: t });
    setDrawMenu(null);
  };

  /** right-click: drawing menu when over a drawing, alert menu otherwise */
  const onCtxMenu = (e: React.MouseEvent) => {
    const el = drawOverlayRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      const hit = hitTest(e.clientX - rect.left, e.clientY - rect.top);
      if (hit) {
        e.preventDefault();
        setSelId(hit.id);
        setCtxMenu(null);
        setDrawMenu({
          x: Math.max(4, Math.min(e.clientX, window.innerWidth - 250)),
          y: Math.max(4, Math.min(e.clientY, window.innerHeight - 340)),
          id: hit.id,
        });
        return;
      }
    }
    if (!onRequestAlert) return;
    const pt = fromMouseEvent(e);
    if (!pt) return;
    e.preventDefault();
    setDrawMenu(null);
    setCtxMenu({
      x: Math.max(4, Math.min(e.clientX, window.innerWidth - 230)),
      y: Math.max(4, Math.min(e.clientY, window.innerHeight - 200)),
      price: pt.price,
    });
  };

  /** double-click a text/label/note drawing to edit it (TV behavior) */
  const onChartDblClick = (e: React.MouseEvent) => {
    if (!showTools) return;
    const el = drawOverlayRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const hit = hitTest(e.clientX - rect.left, e.clientY - rect.top);
    if (!hit) return;
    const dr = drawingsRef.current.find((d) => d.id === hit.id);
    if (!dr) return;
    if (dr.type === "text" || dr.type === "label" || dr.type === "note") {
      const t = window.prompt("Edit text", dr.text ?? "");
      if (t != null) updateDrawing(dr.id, { text: t });
    } else {
      setSelId(dr.id);
      setTool("cursor");
    }
  };

  /** commit a click/drag sequence once it reaches the tool's point count */
  const finishTwoPlus = (
    t: Exclude<Tool, "cursor" | "crosshair">,
    points: DrawPt[],
  ): boolean => {
    const meta = TOOL_META[t];
    if (typeof meta.clicks !== "number" || points.length < meta.clicks) return false;
    if (t === "channel" && points.length === 2) {
      const off = points[1].price - points[0].price || points[0].price * 0.01;
      commitDrawing(t, [
        points[0],
        points[1],
        { time: points[1].time, price: points[1].price + off },
      ]);
      return true;
    }
    commitDrawing(t, points);
    return true;
  };

  const onOverlayClick = (e: React.MouseEvent) => {
    if (!drawingActive) return;
    const raw = fromPointer(e);
    if (!raw) return;
    const pt = applySnap(raw);
    const meta = TOOL_META[tool];
    if (meta.clicks === 1) {
      if (tool === "text" || tool === "note") {
        const text = window.prompt(tool === "text" ? "Text" : "Note");
        if (text) commitDrawing(tool, [pt], text);
        else setPending([]);
        return;
      }
      commitDrawing(tool, [pt]);
      return;
    }
    if (meta.clicks === "path") {
      const now = performance.now();
      const last = lastPathRef.current;
      lastPathRef.current = { t: now, pt };
      const la = last ? toXY(last.pt) : null;
      const lb = toXY(pt);
      const isDbl =
        !!last &&
        now - last.t < 400 &&
        la != null &&
        lb != null &&
        Math.hypot(la.x - lb.x, la.y - lb.y) < 6;
      if (isDbl && pending.length >= 2) {
        commitDrawing("path", pending);
        return;
      }
      const next = [...pending, pt];
      setPending(next);
      if (next.length >= 3) {
        const a = toXY(next[0]);
        const b = toXY(pt);
        if (a && b && Math.hypot(a.x - b.x, a.y - b.y) < 12) commitDrawing("path", next);
      }
      return;
    }
    // numeric clicks >= 2 are handled by mouse-down/move/up (click + drag) below
  };

  const onOverlayDown = (e: React.MouseEvent) => {
    if (!drawingActive || e.button !== 0) return;
    const meta = TOOL_META[tool];
    const raw = fromPointer(e);
    if (!raw) return;
    const pt = applySnap(raw);
    if (tool === "brush" || tool === "highlight") {
      setPending([pt]);
      return;
    }
    // TradingView-style press-drag-release for 2-click tools
    if (typeof meta.clicks === "number" && meta.clicks >= 2) {
      e.preventDefault();
      dragDrawRef.current = { start: pt, base: pending, moved: false };
      if (pending.length === 0) setPending([pt]);
    }
  };

  const onOverlayMove = (e: React.MouseEvent) => {
    if (!drawingActive) return;
    const raw = fromPointer(e);
    if (!raw) return;
    const pt = applySnap(raw);
    setHoverPt(pt);
    const d = dragDrawRef.current;
    if (d && !d.moved) {
      const a = toXY(d.start);
      const b = toXY(pt);
      if (a && b && Math.hypot(a.x - b.x, a.y - b.y) > 4) d.moved = true;
    }
    if ((tool === "brush" || tool === "highlight") && pending.length > 0) {
      const lastPt = pending[pending.length - 1];
      if (lastPt && lastPt.time !== pt.time) setPending((p) => [...p, pt]);
    }
  };

  const onOverlayUp = (e: React.MouseEvent) => {
    if (tool === "brush" || tool === "highlight") {
      if (pending.length < 2) setPending([]);
      else commitDrawing(tool, pending);
      return;
    }
    const d = dragDrawRef.current;
    if (!d) return;
    dragDrawRef.current = null;
    const meta = TOOL_META[tool];
    if (typeof meta.clicks !== "number" || meta.clicks < 2) return;
    const raw = fromPointer(e);
    const end = raw ? applySnap(raw) : hoverPt;
    const pts: DrawPt[] =
      d.moved && end
        ? d.base.length > 0
          ? [...d.base, end]
          : [d.start, end]
        : [...d.base, d.start];
    if (finishTwoPlus(tool as Exclude<Tool, "cursor" | "crosshair">, pts)) return;
    // still collecting points (3-click tools) — keep the sequence
    if (!(d.base.length === 0 && !d.moved)) setPending(pts);
  };

  // ------------------------- cursor tool: select / move / resize via window
  useEffect(() => {
    if (!showTools) return;
    const onDown = (e: MouseEvent) => {
      if (tool !== "cursor" || e.button !== 0 || !api) return;
      const el = drawOverlayRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
      const hit = hitTest(x, y);
      if (!hit) {
        setSelId(null);
        return;
      }
      e.stopImmediatePropagation();
      e.preventDefault();
      setSelId(hit.id);
      const dr = drawingsRef.current.find((d) => d.id === hit.id);
      const raw = fromMouseEvent(e);
      if (!dr || !raw) return;
      if (dr.locked) return; // locked drawings select but never move
      dragRef.current = {
        mode: hit.kind === "anchor" ? "anchor" : "move",
        anchorIdx: hit.idx,
        startPts: dr.points.map((q) => ({ ...q })),
        startPointer: applySnap(raw),
        pushed: false,
        id: hit.id,
      };
    };
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d || tool !== "cursor") {
        // hover highlight under the pointer (cursor tool, not dragging)
        if (tool === "cursor" && !d) {
          const el0 = drawOverlayRef.current;
          if (el0) {
            const rect0 = el0.getBoundingClientRect();
            const hx = e.clientX - rect0.left;
            const hy = e.clientY - rect0.top;
            if (hx < 0 || hy < 0 || hx > rect0.width || hy > rect0.height) setHover(null);
            else {
              const hit0 = hitTest(hx, hy);
              setHover(hit0 ? hit0.id : null);
            }
          }
        }
        return;
      }
      const raw = fromMouseEvent(e);
      if (!raw) return;
      const ptr = applySnap(raw);
      if (!d.pushed) {
        pushHistory(drawingsRef.current);
        d.pushed = true;
      }
      setDrawings((prev) =>
        prev.map((dr) =>
          dr.id === d.id ? { ...dr, points: editPoints(dr, d, ptr) } : dr,
        ),
      );
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("mouseup", onUp, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("mouseup", onUp, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showTools, tool, api, magnetOn, timeframe]);

  const renderPoly = (
    pts: DrawPt[],
    color: string,
    dashed = false,
    width = 1.5,
    opacity = 1,
  ) => {
    const coords = pts.map(toXY).filter((c): c is { x: number; y: number } => c !== null);
    if (coords.length < 2) return null;
    const d = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ");
    return (
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={width}
        strokeDasharray={dashed ? "6 4" : undefined}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={opacity}
        vectorEffect="non-scaling-stroke"
      />
    );
  };

  /** extend a segment through p1 to the plot edge (ray / info line helper) */
  const extendedLine = (
    a: { x: number; y: number },
    b: { x: number; y: number },
    dir: "right" | "both",
  ): { x1: number; y1: number; x2: number; y2: number } | null => {
    const W = box.w;
    const H = box.h;
    if (W <= 0 || H <= 0) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) < 0.5) {
      return dir === "both"
        ? { x1: a.x, y1: 0, x2: a.x, y2: H }
        : { x1: a.x, y1: a.y, x2: a.x, y2: dy >= 0 ? H : 0 };
    }
    const yAt = (x: number) => a.y + (dy * (x - a.x)) / dx;
    if (dir === "both") return { x1: 0, y1: yAt(0), x2: W, y2: yAt(W) };
    const endX = dx >= 0 ? W : 0;
    return { x1: a.x, y1: a.y, x2: endX, y2: yAt(endX) };
  };

  const DEFAULT_COLOR: Partial<Record<Drawing["type"], string>> = {
    trend: "#2196f3",
    ray: "#2196f3",
    infoline: "#8b8b93",
    channel: "#2196f3",
    hline: "#d4af37",
    vline: "#d4af37",
    arrowup: "#16c784",
    arrowdown: "#ea3943",
    fib: "#d4af37",
    fibext: "#d4af37",
    rect: "rgba(212,175,55,0.9)",
    triangle: "rgba(212,175,55,0.9)",
    ellipse: "rgba(212,175,55,0.9)",
    brush: "#d4af37",
    highlight: "#d4af37",
    path: "rgba(212,175,55,0.9)",
    text: "#e8e8ec",
    label: "#d4af37",
    note: "#d4af37",
    daterange: "#2196f3",
    measure: "#d4af37",
  };

  const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
  const FIB_EXT_LEVELS = [0, 0.382, 0.5, 0.618, 1, 1.272, 1.618];
  const fibColor = (k: number) =>
    k === 0.5 ? "#e8e8ec" : k <= 0.382 ? "#16c784" : k >= 0.618 ? "#ea3943" : "#d4af37";

  const renderFibLevels = (
    dr: Drawing,
    color: string,
    ext: boolean,
  ) => {
    if (dr.points.length < 2) return null;
    const a = dr.points[0];
    const b = dr.points[1];
    const xyA = toXY(a);
    const xyB = toXY(b);
    if (!xyA || !xyB) return null;
    const base = ext ? (dr.points[2]?.price ?? b.price) : a.price;
    const span = b.price - a.price;
    const left = Math.min(xyA.x, xyB.x) - 40;
    const right = Math.max(xyA.x, xyB.x) + 120;
    const levels = ext ? FIB_EXT_LEVELS : FIB_LEVELS;
    const W = box.w;
    return (
      <g key={dr.id}>
        <line
          x1={xyA.x}
          y1={xyA.y}
          x2={xyA.x}
          y2={xyB.y}
          stroke={color}
          strokeWidth={1}
          strokeDasharray="4 4"
          opacity={0.6}
          vectorEffect="non-scaling-stroke"
        />
        <line
          x1={xyB.x}
          y1={xyA.y}
          x2={xyB.x}
          y2={xyB.y}
          stroke={color}
          strokeWidth={1}
          strokeDasharray="4 4"
          opacity={0.6}
          vectorEffect="non-scaling-stroke"
        />
        {levels.map((k) => {
          const price = base + span * k;
          const y = xyA.y + ((price - a.price) / (span || 1)) * (xyB.y - xyA.y);
          const c = fibColor(k);
          const label = `${(k * 100).toFixed(k * 100 % 1 === 0 ? 0 : 1)}%  ${fmtPrice(price)}`;
          const lx = Math.min(right, (W || right) - 96);
          return (
            <g key={k}>
              <line
                x1={left}
                y1={y}
                x2={right}
                y2={y}
                stroke={c}
                strokeWidth={1}
                opacity={0.9}
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={lx}
                y={y - 3}
                fill={c}
                fontSize={9}
                fontFamily="var(--font-geist-mono), monospace"
              >
                {label}
              </text>
            </g>
          );
        })}
      </g>
    );
  };

  const renderDrawing = (dr: Drawing) => {
    if (dr.hidden) return null;
    const color = dr.color ?? DEFAULT_COLOR[dr.type] ?? "#d4af37";
    /** effective stroke width: user override or the renderer's default */
    const sw = (def: number) =>
      (dr.width ?? def) + (hoverId === dr.id && selId !== dr.id ? 1 : 0);
    const p = dr.points;
    const xy = p.length ? toXY(p[0]) : null;

    switch (dr.type) {
      case "hline": {
        if (!xy) return null;
        const W = box.w;
        return (
          <g key={dr.id}>
            <line
              x1={0}
              y1={xy.y}
              x2={W || 1}
              y2={xy.y}
              stroke={color}
              strokeWidth={sw(1)}
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
            />
            <rect x={(W || 70) - 68} y={xy.y - 8} width={64} height={16} rx={2} fill={color} />
            <text
              x={(W || 70) - 64}
              y={xy.y + 4}
              fill="#050505"
              fontSize={10}
              fontWeight={700}
              fontFamily="var(--font-geist-mono), monospace"
            >
              {fmtPrice(p[0].price)}
            </text>
          </g>
        );
      }
      case "vline": {
        if (!xy) return null;
        const H = box.h;
        return (
          <g key={dr.id}>
            <line
              x1={xy.x}
              y1={0}
              x2={xy.x}
              y2={H || 1}
              stroke={color}
              strokeWidth={sw(1)}
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
            />
            <rect x={xy.x - 34} y={(H || 20) - 18} width={68} height={16} rx={2} fill={color} />
            <text
              x={xy.x - 30}
              y={(H || 20) - 6}
              fill="#050505"
              fontSize={10}
              fontWeight={700}
              fontFamily="var(--font-geist-mono), monospace"
            >
              {fmtTime(p[0].time)}
            </text>
          </g>
        );
      }
      case "trend":
        return <g key={dr.id}>{renderPoly(p, color, false, sw(1.5))}</g>;
      case "ray":
      case "infoline": {
        if (p.length < 2) return null;
        const a = toXY(p[0]);
        const b = toXY(p[1]);
        if (!a || !b) return null;
        const ln = extendedLine(a, b, dr.type === "ray" ? "right" : "both");
        if (!ln) return renderPoly(p, color, false, sw(1.5));
        return (
          <g key={dr.id}>
            <line
              x1={ln.x1}
              y1={ln.y1}
              x2={ln.x2}
              y2={ln.y2}
              stroke={color}
              strokeWidth={sw(1.5)}
              vectorEffect="non-scaling-stroke"
            />
            <circle cx={a.x} cy={a.y} r={3} fill={color} />
            <circle cx={b.x} cy={b.y} r={3} fill={color} />
          </g>
        );
      }
      case "channel": {
        if (p.length < 3) return null;
        const a = toXY(p[0]);
        const b = toXY(p[1]);
        const b2 = toXY(p[2]);
        if (!a || !b || !b2) return null;
        const off = p[2].price - p[1].price;
        const a2 = toXY({ time: p[0].time, price: p[0].price + off });
        const l1 = extendedLine(a, b, "right");
        const l2 = a2 ? extendedLine(a2, b2, "right") : null;
        return (
          <g key={dr.id}>
            {l1 && (
              <line
                x1={l1.x1}
                y1={l1.y1}
                x2={l1.x2}
                y2={l1.y2}
                stroke={color}
                strokeWidth={sw(1.5)}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {l2 && (
              <line
                x1={l2.x1}
                y1={l2.y1}
                x2={l2.x2}
                y2={l2.y2}
                stroke={color}
                strokeWidth={sw(1.5)}
                strokeDasharray="6 4"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </g>
        );
      }
      case "arrowup":
      case "arrowdown": {
        if (p.length < 2 || !xy) return null;
        const b = toXY(p[1]);
        if (!b) return null;
        const up = dr.type === "arrowup";
        const head = up ? 10 : -10;
        return (
          <g key={dr.id}>
            <line
              x1={xy.x}
              y1={xy.y}
              x2={b.x}
              y2={b.y - head}
              stroke={color}
              strokeWidth={sw(2)}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <polygon
              points={`${b.x},${b.y} ${b.x - 5},${b.y - head} ${b.x + 5},${b.y - head}`}
              fill={color}
            />
          </g>
        );
      }
      case "fib":
        return renderFibLevels(dr, color, false);
      case "fibext":
        return renderFibLevels(dr, color, true);
      case "rect": {
        if (p.length < 4) return null;
        const xys = p.map(toXY).filter((c): c is { x: number; y: number } => c !== null);
        if (xys.length < 4) return null;
        const d = `${xys.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ")} Z`;
        return (
          <g key={dr.id}>
            <path d={d} fill="rgba(212,175,55,0.08)" stroke={color} strokeWidth={sw(1.5)} vectorEffect="non-scaling-stroke" />
          </g>
        );
      }
      case "triangle": {
        if (p.length < 3) return null;
        const xys = p.map(toXY).filter((c): c is { x: number; y: number } => c !== null);
        if (xys.length < 3) return null;
        const d = `${xys.map((c, i) => `${i === 0 ? "M" : "L"}${c.x},${c.y}`).join(" ")} Z`;
        return (
          <g key={dr.id}>
            <path d={d} fill="rgba(212,175,55,0.08)" stroke={color} strokeWidth={sw(1.5)} vectorEffect="non-scaling-stroke" />
          </g>
        );
      }
      case "ellipse": {
        if (p.length < 2 || !xy) return null;
        const b = toXY(p[1]);
        if (!b) return null;
        const cx = (xy.x + b.x) / 2;
        const cy = (xy.y + b.y) / 2;
        const rx = Math.abs(b.x - xy.x) / 2;
        const ry = Math.abs(b.y - xy.y) / 2;
        return (
          <g key={dr.id}>
            <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="rgba(212,175,55,0.08)" stroke={color} strokeWidth={sw(1.5)} vectorEffect="non-scaling-stroke" />
          </g>
        );
      }
      case "brush":
        return <g key={dr.id}>{renderPoly(p, color, false, sw(1.5))}</g>;
      case "highlight":
        return <g key={dr.id}>{renderPoly(p, color, false, dr.width ?? 9, 0.35)}</g>;
      case "path":
        return <g key={dr.id}>{renderPoly(p, color, false, sw(1.5))}</g>;
      case "text": {
        if (!xy) return null;
        return (
          <text
            key={dr.id}
            x={xy.x}
            y={xy.y}
            fill={color}
            fontSize={11}
            fontFamily="var(--font-geist-sans), system-ui"
          >
            {dr.text ?? ""}
          </text>
        );
      }
      case "label": {
        if (!xy) return null;
        const txt = fmtPrice(p[0].price);
        const w = txt.length * 6.6 + 14;
        return (
          <g key={dr.id}>
            <rect x={xy.x} y={xy.y - 9} width={w} height={18} rx={3} fill={color} />
            <text
              x={xy.x + w / 2}
              y={xy.y + 4}
              textAnchor="middle"
              fill="#050505"
              fontSize={11}
              fontWeight={700}
              fontFamily="var(--font-geist-mono), monospace"
            >
              {txt}
            </text>
          </g>
        );
      }
      case "note": {
        if (!xy) return null;
        return (
          <g key={dr.id}>
            <rect
              x={xy.x}
              y={xy.y - 36}
              width={140}
              height={36}
              rx={4}
              fill="rgba(212,175,55,0.15)"
              stroke={color}
              strokeWidth={sw(1)}
            />
            <text x={xy.x + 6} y={xy.y - 14} fill="#e8e8ec" fontSize={10}>
              {(dr.text ?? "").slice(0, 28)}
            </text>
          </g>
        );
      }
      case "daterange": {
        if (p.length < 2 || !xy) return null;
        const b = toXY(p[1]);
        if (!b) return null;
        const x0 = Math.min(xy.x, b.x);
        const x1 = Math.max(xy.x, b.x);
        const y0 = Math.min(xy.y, b.y);
        const y1 = Math.max(xy.y, b.y);
        const t0 = Math.min(p[0].time, p[1].time);
        const t1 = Math.max(p[0].time, p[1].time);
        const bars = Math.max(1, Math.round((t1 - t0) / timeframeSeconds(timeframe)));
        const pct = p[0].price ? ((p[1].price - p[0].price) / p[0].price) * 100 : 0;
        return (
          <g key={dr.id}>
            <rect
              x={x0}
              y={y0}
              width={x1 - x0}
              height={y1 - y0}
              fill="rgba(33,150,243,0.06)"
              stroke={color}
              strokeWidth={sw(1)}
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
            />
            <text x={x0 + 4} y={y0 - 5} fill={color} fontSize={10} fontWeight={600}>
              {bars} bars · {pct >= 0 ? "+" : ""}
              {pct.toFixed(2)}% · {fmtTime(t0)} → {fmtTime(t1)}
            </text>
          </g>
        );
      }
      case "measure": {
        if (p.length < 2 || !xy) return null;
        const b = toXY(p[1]);
        if (!b) return null;
        const dP = p[1].price - p[0].price;
        const pct = p[0].price ? (dP / p[0].price) * 100 : 0;
        const bars = Math.max(
          1,
          Math.round(Math.abs(p[1].time - p[0].time) / timeframeSeconds(timeframe)),
        );
        const midX = (xy.x + b.x) / 2;
        const midY = (xy.y + b.y) / 2;
        return (
          <g key={dr.id}>
            <line
              x1={xy.x}
              y1={xy.y}
              x2={b.x}
              y2={b.y}
              stroke={color}
              strokeWidth={sw(1.5)}
              strokeDasharray="6 4"
              vectorEffect="non-scaling-stroke"
            />
            <circle cx={xy.x} cy={xy.y} r={3} fill={color} />
            <circle cx={b.x} cy={b.y} r={3} fill={color} />
            <rect
              x={midX - 62}
              y={midY - 22}
              width={124}
              height={17}
              rx={3}
              fill="rgba(5,5,5,0.85)"
              stroke={color}
              strokeWidth={sw(1)}
            />
            <text
              x={midX}
              y={midY - 10}
              textAnchor="middle"
              fill={color}
              fontSize={10}
              fontWeight={600}
              fontFamily="var(--font-geist-mono), monospace"
            >
              {dP >= 0 ? "+" : "−"}
              {fmtPrice(Math.abs(dP))} ({pct >= 0 ? "+" : ""}
              {pct.toFixed(2)}%) · {bars}
            </text>
          </g>
        );
      }
      default:
        return null;
    }
  };

  const previewPts =
    drawingActive && pending.length > 0 && hoverPt ? [...pending, hoverPt] : [];
  const selDrawing = selId != null ? drawings.find((d) => d.id === selId) : null;
  const activeDr =
    selDrawing ??
    (hoverId != null ? (drawings.find((d) => d.id === hoverId) ?? null) : null);
  const legendBar = hoverLegend ?? lastLegend;
  const legendChange = legendBar && legendBar.open ? legendBar.close - legendBar.open : 0;
  const legendPct = legendBar && legendBar.open ? (legendChange / legendBar.open) * 100 : 0;
  const legendUp = legendChange >= 0;
  const countdownSec =
    showCountdown && replayTo == null && lastLegend
      ? Math.max(0, lastLegend.time + timeframeSeconds(timeframe) - nowSec)
      : null;

  return (
    <div
      className="flex h-full min-h-0 flex-col rounded-lg border border-border bg-panel"
      onContextMenu={onCtxMenu}
      onDoubleClick={onChartDblClick}
    >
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

        <div className="ml-auto flex flex-wrap items-center justify-end gap-2 text-[11px]">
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
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div ref={containerRef} className="absolute inset-0" />

        {/* TV-style OHLC + indicator legend */}
        {showLegend && (
          <div
            className={`pointer-events-none absolute top-1.5 z-10 flex max-h-[calc(100%-0.75rem)] flex-col gap-0.5 overflow-hidden pr-14 text-[11px] ${
              showTools ? "left-12" : "left-2"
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
            {historyLoading && (
              <span className="text-gold">Loading history…</span>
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

        {/* zoom / reset / screenshot / fullscreen cluster (bottom-right) */}
        {showLegend && (
          <div className="absolute bottom-7 right-2 z-20 flex items-center gap-0.5 rounded-lg border border-border bg-panel/90 p-1 backdrop-blur">
            <button
              type="button"
              title="Zoom in"
              onClick={() => zoomBy(0.75)}
              className="rounded p-1 text-muted hover:bg-panel-2 hover:text-gold"
            >
              <ZoomIn className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Zoom out"
              onClick={() => zoomBy(4 / 3)}
              className="rounded p-1 text-muted hover:bg-panel-2 hover:text-gold"
            >
              <ZoomOut className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Reset view"
              onClick={resetView}
              className="rounded p-1 text-muted hover:bg-panel-2 hover:text-gold"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <span className="h-3 w-px bg-border" />
            <button
              type="button"
              title="Save screenshot"
              onClick={takeScreenshot}
              className="rounded p-1 text-muted hover:bg-panel-2 hover:text-gold"
            >
              <Camera className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Fullscreen"
              onClick={toggleFullscreen}
              className="rounded p-1 text-muted hover:bg-panel-2 hover:text-gold"
            >
              {fullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
            </button>
          </div>
        )}

        {/* TV-style "jump to realtime" pill when scrolled back in history */}
        {showLegend && !atEdge && replayTo == null && (
          <button
            type="button"
            onClick={() => {
              try {
                chartRef.current?.timeScale().scrollToRealTime();
              } catch {
                /* chart not ready */
              }
              setAtEdge(true);
            }}
            className="absolute bottom-7 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-gold/50 bg-panel/95 px-3 py-1.5 text-[11px] font-medium text-gold shadow-lg backdrop-blur transition-colors hover:bg-gold/10"
          >
            Go to realtime
            <span aria-hidden>→</span>
          </button>
        )}

        {/* drawing toolbar */}
        {showTools && (
          <div className="absolute left-2 top-2 z-20 flex max-h-[calc(100%-1rem)] flex-col gap-0.5 overflow-y-auto rounded-lg border border-border bg-panel/90 p-1 backdrop-blur">
            {TOOL_ORDER.map((key, i) => {
              const meta = TOOL_META[key];
              const prev = i > 0 ? TOOL_META[TOOL_ORDER[i - 1]] : null;
              const sep = prev !== null && prev.group !== meta.group;
              return (
                <div key={key}>
                  {sep && <div className="my-1 border-t border-border" />}
                  <button
                    type="button"
                    title={meta.label}
                    onClick={() => {
                      setTool(key);
                      setPending([]);
                      setHoverPt(null);
                      dragRef.current = null;
                    }}
                    className={`rounded p-1.5 transition-colors ${
                      tool === key
                        ? "bg-gold/20 text-gold"
                        : "text-muted/80 hover:bg-panel-2 hover:text-text"
                    }`}
                  >
                    <meta.icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              );
            })}
            <div className="my-1 border-t border-border" />
            <button
              type="button"
              title={
                magnetOn === 0
                  ? "Magnet: off"
                  : magnetOn === 1
                    ? "Magnet: normal (8px snap)"
                    : "Magnet: strong (16px snap)"
              }
              onClick={() => setMagnet(((magnetOn + 1) % 3) as 0 | 1 | 2)}
              className={`rounded p-1.5 transition-colors ${
                magnetOn > 0
                  ? "bg-gold/20 text-gold"
                  : "text-muted/80 hover:bg-panel-2 hover:text-text"
              }`}
            >
              <Magnet className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Objects list"
              onClick={() => setTreeOpen((o) => !o)}
              className={`rounded p-1.5 transition-colors ${
                treeOpen
                  ? "bg-gold/20 text-gold"
                  : "text-muted/80 hover:bg-panel-2 hover:text-text"
              }`}
            >
              <Layers className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Undo (Ctrl+Z)"
              disabled={histLen === 0 && pending.length === 0}
              onClick={() => {
                if (pending.length > 0) {
                  setPending([]);
                  setHoverPt(null);
                } else {
                  undo();
                }
              }}
              className="rounded p-1.5 text-muted/80 transition-colors hover:bg-panel-2 hover:text-text disabled:opacity-30"
            >
              <Undo2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Redo (Ctrl+Shift+Z)"
              disabled={redoLen === 0}
              onClick={() => redo()}
              className="rounded p-1.5 text-muted/80 transition-colors hover:bg-panel-2 hover:text-text disabled:opacity-30"
            >
              <Redo2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        )}

        {/* object tree (drawing list) */}
        {showTools && treeOpen && (
          <div className="absolute right-2 top-2 z-20 flex max-h-[calc(100%-1rem)] w-60 flex-col overflow-y-auto rounded-lg border border-border bg-panel/95 p-2 shadow-xl backdrop-blur">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-text">
                Drawings ({drawings.length})
              </span>
              <button
                type="button"
                onClick={() => {
                  pushHistory(drawingsRef.current);
                  setDrawings([]);
                  setSelId(null);
                }}
                disabled={drawings.length === 0}
                className="text-[10px] text-muted hover:text-bear disabled:opacity-40"
              >
                Clear all
              </button>
            </div>
            {drawings.length === 0 && (
              <div className="py-2 text-[11px] text-muted">
                Nothing yet — pick a tool on the left.
              </div>
            )}
            {[...drawings].reverse().map((dr) => (
              <div
                key={dr.id}
                onClick={() => {
                  setSelId(dr.id);
                  setTool("cursor");
                }}
                className={`flex cursor-pointer items-center gap-1 rounded px-1 py-1 text-[11px] ${
                  selId === dr.id
                    ? "bg-gold/15 text-gold"
                    : "text-muted hover:bg-panel-2 hover:text-text"
                }`}
              >
                <button
                  type="button"
                  title={dr.hidden ? "Show" : "Hide"}
                  onClick={(e) => {
                    e.stopPropagation();
                    pushHistory(drawingsRef.current);
                    setDrawings((list) =>
                      list.map((x) => (x.id === dr.id ? { ...x, hidden: !x.hidden } : x)),
                    );
                  }}
                  className="rounded p-0.5 hover:bg-panel"
                >
                  {dr.hidden ? (
                    <EyeOff className="h-3 w-3" strokeWidth={1.75} />
                  ) : (
                    <Eye className="h-3 w-3" strokeWidth={1.75} />
                  )}
                </button>
                <button
                  type="button"
                  title={dr.locked ? "Unlock drawing" : "Lock drawing"}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateDrawing(dr.id, { locked: !dr.locked });
                  }}
                  className={`rounded p-0.5 hover:bg-panel ${dr.locked ? "text-gold" : "hover:text-text"}`}
                >
                  {dr.locked ? (
                    <Lock className="h-3 w-3" strokeWidth={1.75} />
                  ) : (
                    <Unlock className="h-3 w-3" strokeWidth={1.75} />
                  )}
                </button>
                <span className="flex-1 truncate">
                  {dr.text?.slice(0, 18) ||
                    `${TOOL_META[dr.type].label}${
                      (dr.type === "hline" || dr.type === "label") && dr.points[0]
                        ? ` · ${fmtPrice(dr.points[0].price)}`
                        : ""
                    }`}
                </span>
                <button
                  type="button"
                  title="Delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    pushHistory(drawingsRef.current);
                    setDrawings((list) => list.filter((x) => x.id !== dr.id));
                    if (selId === dr.id) setSelId(null);
                  }}
                  className="rounded p-0.5 hover:bg-panel hover:text-bear"
                >
                  <Trash2 className="h-3 w-3" strokeWidth={1.75} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* selected drawing style editor (color / width / delete) */}
        {showTools && selDrawing && !selDrawing.hidden && (
          <div className="absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-panel/95 px-2 py-1 shadow-xl backdrop-blur">
            <span className="text-[10px] font-semibold uppercase text-muted">
              {TOOL_META[selDrawing.type].label}
            </span>
            <span className="h-3 w-px bg-border" />
            {STYLE_COLORS.map((c) => {
              const active =
                (selDrawing.color ?? DEFAULT_COLOR[selDrawing.type] ?? "#d4af37") === c;
              return (
                <button
                  key={c}
                  type="button"
                  title={`Color ${c}`}
                  onClick={() => updateDrawing(selDrawing.id, { color: c })}
                  className={`h-4 w-4 rounded-full border-2 transition-transform hover:scale-110 ${
                    active ? "border-text" : "border-transparent"
                  }`}
                  style={{ backgroundColor: c }}
                />
              );
            })}
            <span className="h-3 w-px bg-border" />
            {STYLE_WIDTHS.map((w) => (
              <button
                key={w}
                type="button"
                title={`${w}px stroke`}
                onClick={() => updateDrawing(selDrawing.id, { width: w })}
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                  selDrawing.width === w
                    ? "bg-gold text-black"
                    : "text-muted hover:bg-panel-2 hover:text-text"
                }`}
              >
                {w}
              </button>
            ))}
            <span className="h-3 w-px bg-border" />
            <button
              type="button"
              title={selDrawing.locked ? "Unlock drawing" : "Lock drawing"}
              onClick={() => updateDrawing(selDrawing.id, { locked: !selDrawing.locked })}
              className={`rounded p-1 ${selDrawing.locked ? "text-gold" : "text-muted hover:bg-panel-2 hover:text-text"}`}
            >
              {selDrawing.locked ? (
                <Lock className="h-3 w-3" strokeWidth={1.75} />
              ) : (
                <Unlock className="h-3 w-3" strokeWidth={1.75} />
              )}
            </button>
            <button
              type="button"
              title="Delete drawing"
              onClick={() => deleteDrawing(selDrawing.id)}
              className="rounded p-1 text-muted hover:bg-panel-2 hover:text-bear"
            >
              <Trash2 className="h-3 w-3" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              title="Deselect (Esc)"
              onClick={() => setSelId(null)}
              className="rounded p-1 text-muted hover:bg-panel-2 hover:text-text"
            >
              <X className="h-3 w-3" strokeWidth={1.75} />
            </button>
          </div>
        )}

        {/* drawings */}
        {showTools && (
          <svg
            data-draw-tick={drawTick}
            className="pointer-events-none absolute inset-0 z-[5] h-full w-full"
            aria-hidden
          >
            {alerts?.map((a) => {
              const y = api ? api.series.priceToCoordinate(a.price) : null;
              if (y == null) return null;
              const up = a.condition === "above";
              const c = up ? "#16c784" : "#ea3943";
              const chipX = Math.max(4, (box.w || 120) - 108);
              return (
                <g key={a.id}>
                  <line
                    x1={0}
                    y1={y}
                    x2={box.w || 1}
                    y2={y}
                    stroke={c}
                    strokeWidth={1}
                    strokeDasharray="8 4"
                    opacity={0.85}
                    vectorEffect="non-scaling-stroke"
                  />
                  <rect x={chipX} y={y - 8} width={104} height={16} rx={2} fill={c} />
                  <text
                    x={chipX + 4}
                    y={y + 4}
                    fill="#050505"
                    fontSize={10}
                    fontWeight={700}
                    fontFamily="var(--font-geist-mono), monospace"
                  >
                    {up ? "▲" : "▼"} {fmtPrice(a.price)}
                  </text>
                </g>
              );
            })}
            {drawings.map(renderDrawing)}
            {activeDr && !activeDr.hidden && (
              <g>
                {activeDr.points.map((pt, i) => {
                  const c = toXY(pt);
                  if (!c) return null;
                  return (
                    <circle
                      key={i}
                      cx={c.x}
                      cy={c.y}
                      r={4.5}
                      fill="#050505"
                      stroke="#d4af37"
                      strokeWidth={1.5}
                    />
                  );
                })}
              </g>
            )}
            {previewPts.length >= 1 && renderPoly(previewPts, "#d4af37", true)}
          </svg>
        )}
        {showTools && (
          <div
            ref={drawOverlayRef}
            className="absolute inset-0 z-[6]"
            style={{
              pointerEvents: drawingActive ? "auto" : "none",
              cursor: drawingActive ? "crosshair" : undefined,
            }}
            onClick={drawingActive ? onOverlayClick : undefined}
            onMouseMove={drawingActive ? onOverlayMove : undefined}
            onMouseDown={drawingActive ? onOverlayDown : undefined}
            onMouseUp={drawingActive ? onOverlayUp : undefined}
            onMouseLeave={
              drawingActive
                ? () => {
                    const hp = hoverPt;
                    setHoverPt(null);
                    if (tool === "brush" || tool === "highlight") {
                      if (pending.length >= 2) commitDrawing(tool, pending);
                      else setPending([]);
                      return;
                    }
                    const d = dragDrawRef.current;
                    if (!d) return;
                    dragDrawRef.current = null;
                    const meta = TOOL_META[tool];
                    const clicks = typeof meta.clicks === "number" ? meta.clicks : 2;
                    if (d.moved && hp) {
                      const pts = d.base.length > 0 ? [...d.base, hp] : [d.start, hp];
                      if (pts.length >= clicks)
                        finishTwoPlus(tool as Exclude<Tool, "cursor" | "crosshair">, pts);
                      else setPending(pts);
                    } else if (!d.moved && d.base.length > 0) {
                      setPending([...d.base, d.start]);
                    }
                  }
                : undefined
            }
          />
        )}

        {/* alert context menu (right-click on the chart) */}
        {ctxMenu && (() => {
          // nearest active alert within ~0.15% of the clicked price → removable
          const near =
            alerts && alerts.length > 0 && ctxMenu.price > 0
              ? alerts.find(
                  (a) => Math.abs(a.price - ctxMenu.price) / ctxMenu.price <= 0.0015,
                )
              : undefined;
          return (
            <div
              data-ctx-menu
              className="fixed z-50 w-52 rounded-lg border border-border bg-panel p-1 shadow-2xl"
              style={{ left: ctxMenu.x, top: ctxMenu.y }}
            >
              <div className="px-2 py-1 text-[10px] font-semibold uppercase text-muted">
                Alert · {fmtPrice(ctxMenu.price)}
              </div>
              <button
                type="button"
                onClick={() => {
                  onRequestAlert?.(ctxMenu.price, "above");
                  setCtxMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs text-text hover:bg-panel-2"
              >
                <span className="h-2 w-2 rounded-full bg-bull" />
                Alert when price is above
              </button>
              <button
                type="button"
                onClick={() => {
                  onRequestAlert?.(ctxMenu.price, "below");
                  setCtxMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs text-text hover:bg-panel-2"
              >
                <span className="h-2 w-2 rounded-full bg-bear" />
                Alert when price is below
              </button>
              {near && onRemoveAlert && (
                <button
                  type="button"
                  onClick={() => {
                    onRemoveAlert(near.id);
                    setCtxMenu(null);
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs text-bear hover:bg-bear/10"
                >
                  <Trash2 className="h-3 w-3" strokeWidth={1.75} />
                  Remove alert · {fmtPrice(near.price)}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(String(ctxMenu.price));
                  setCtxMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs text-muted hover:bg-panel-2 hover:text-text"
              >
                Copy price
              </button>
            </div>
          );
        })()}

        {/* drawing context menu (TradingView-style) */}
        {drawMenu && (() => {
          const dr = drawings.find((d) => d.id === drawMenu.id);
          if (!dr) return null;
          const isText = dr.type === "text" || dr.type === "label" || dr.type === "note";
          const itemCls =
            "flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] text-text transition-colors hover:bg-panel-2";
          return (
            <div
              data-ctx-menu
              className="fixed z-50 w-56 rounded-md border border-border bg-panel-2 py-1 shadow-xl shadow-black/60"
              style={{ left: drawMenu.x, top: drawMenu.y }}
            >
              <div className="px-2.5 pb-1 pt-1 text-[9px] uppercase tracking-widest text-muted">
                {dr.type.replace("_", " ")}
              </div>
              {isText && (
                <button
                  type="button"
                  className={itemCls}
                  onClick={() => editDrawingText(dr)}
                >
                  <Pencil size={12} className="text-muted" /> Edit text
                </button>
              )}
              <div className="my-1 h-px bg-border" />
              <div className="flex items-center gap-1.5 px-2.5 pb-1.5">
                {STYLE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    title={c}
                    className="h-4 w-4 rounded-full border border-border transition-transform hover:scale-110"
                    style={{ backgroundColor: c }}
                    onClick={() => {
                      updateDrawing(dr.id, { color: c });
                      setDrawMenu(null);
                    }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1.5 px-2.5 pb-1.5">
                {STYLE_WIDTHS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    title={`${w}px`}
                    className="flex h-4 w-6 items-center justify-center rounded border border-border text-[9px] text-muted transition-colors hover:border-gold hover:text-gold"
                    onClick={() => {
                      updateDrawing(dr.id, { width: w });
                      setDrawMenu(null);
                    }}
                  >
                    {w}
                  </button>
                ))}
              </div>
              <div className="my-1 h-px bg-border" />
              <button
                type="button"
                className={itemCls}
                onClick={() => {
                  updateDrawing(dr.id, { locked: !dr.locked });
                  setDrawMenu(null);
                }}
              >
                {dr.locked ? (
                  <>
                    <Unlock size={12} className="text-muted" /> Unlock
                  </>
                ) : (
                  <>
                    <Lock size={12} className="text-muted" /> Lock
                  </>
                )}
              </button>
              <button
                type="button"
                className={itemCls}
                onClick={() => {
                  pasteDrawing(dr);
                  setDrawMenu(null);
                }}
              >
                <Copy size={12} className="text-muted" /> Clone
              </button>
              <button
                type="button"
                className={itemCls}
                onClick={() => {
                  updateDrawing(dr.id, { hidden: !dr.hidden });
                  setDrawMenu(null);
                }}
              >
                {dr.hidden ? (
                  <>
                    <Eye size={12} className="text-muted" /> Show
                  </>
                ) : (
                  <>
                    <EyeOff size={12} className="text-muted" /> Hide
                  </>
                )}
              </button>
              {onRequestAlert && dr.points.length > 0 && (
                <>
                  <div className="my-1 h-px bg-border" />
                  <button
                    type="button"
                    className={itemCls}
                    onClick={() => {
                      onRequestAlert(dr.points[dr.points.length - 1].price, "above");
                      setDrawMenu(null);
                    }}
                  >
                    Alert above line
                  </button>
                  <button
                    type="button"
                    className={itemCls}
                    onClick={() => {
                      onRequestAlert(dr.points[dr.points.length - 1].price, "below");
                      setDrawMenu(null);
                    }}
                  >
                    Alert below line
                  </button>
                </>
              )}
              <div className="my-1 h-px bg-border" />
              <button
                type="button"
                className={`${itemCls} text-bear`}
                onClick={() => {
                  deleteDrawing(dr.id);
                  setDrawMenu(null);
                }}
              >
                Remove
              </button>
            </div>
          );
        })()}

        {status.loading && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-panel/70 text-sm text-muted">
            Loading {symbol} · {timeframe}…
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(PriceChart);
