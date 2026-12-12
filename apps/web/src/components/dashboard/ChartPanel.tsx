"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Camera,
  Crosshair,
  Maximize2,
  MousePointer2,
  PenLine,
  Ruler,
  Settings,
  Spline,
  StickyNote,
  TrendingUp,
  Type,
  Undo2,
} from "lucide-react";
import PriceChart, {
  type ApiHandle,
  type ChartStatus,
  type LastCandle,
} from "@/components/PriceChart";
import { CoinIcon } from "./bits";
import type { AnalyzeResponse } from "@/lib/api";
import type { Instrument, Market, Timeframe } from "@/lib/types";
import { fmtUsd } from "@/lib/format";

const QUICK_TFS: Timeframe[] = ["1m", "5m", "15m", "1h", "4h", "1D"];
const ALL_TFS: Timeframe[] = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"];

const TF_SEC: Record<Timeframe, number> = {
  "1m": 60,
  "3m": 180,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "2h": 7200,
  "4h": 14400,
  "1D": 86400,
  "1W": 604800,
};

const RANGE_SEC: Record<string, number> = {
  "1D": 86_400,
  "5D": 5 * 86_400,
  "1M": 30 * 86_400,
  "3M": 91 * 86_400,
  "6M": 182 * 86_400,
  "1Y": 365 * 86_400,
  All: 5 * 365 * 86_400,
};

const TZ_LABEL = (() => {
  try {
    return (
      new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
        .formatToParts(new Date())
        .find((p) => p.type === "timeZoneName")?.value ?? "UTC"
    );
  } catch {
    return "UTC";
  }
})();

function ytdSec(): number {
  const jan1 = new Date(new Date().getFullYear(), 0, 1).getTime();
  return Math.max(86_400, Date.now() - jan1);
}

/** Pick the smallest timeframe that fits the range inside the first-page cap (older bars lazy-load). */
function rangeToView(range: string): { tf: Timeframe; limit: number } {
  const sec = range === "YTD" ? ytdSec() : RANGE_SEC[range];
  for (const tf of ALL_TFS) {
    const bars = Math.ceil(sec / TF_SEC[tf]);
    if (bars >= 20 && bars <= 1500) return { tf, limit: bars };
  }
  return { tf: "1W", limit: 1500 };
}

/** Isolated 1s clock — never re-renders the chart panel. */
function Clock() {
  const [s, setS] = useState("");
  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setS(
        d.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        })
      );
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span>
      {s || "—"} <span className="text-muted/70">({TZ_LABEL})</span>
    </span>
  );
}

type Tool =
  | "cursor"
  | "crosshair"
  | "trend"
  | "draw"
  | "text"
  | "measure"
  | "path"
  | "note";

interface DrawPt {
  time: number;
  price: number;
}

type Drawing =
  | { id: number; type: "trend" | "measure" | "path" | "draw"; points: DrawPt[] }
  | { id: number; type: "text" | "note"; at: DrawPt; text: string };

const TOOLS: { key: Tool; icon: typeof MousePointer2; label: string }[] = [
  { key: "cursor", icon: MousePointer2, label: "Cursor" },
  { key: "crosshair", icon: Crosshair, label: "Crosshair" },
  { key: "trend", icon: TrendingUp, label: "Trend line" },
  { key: "draw", icon: PenLine, label: "Draw" },
  { key: "text", icon: Type, label: "Text" },
  { key: "measure", icon: Ruler, label: "Measure" },
  { key: "path", icon: Spline, label: "Path" },
  { key: "note", icon: StickyNote, label: "Note" },
];

const INDICATOR_OPTS = [
  { key: "ema20", label: "EMA 20" },
  { key: "ema50", label: "EMA 50" },
  { key: "sma50", label: "SMA 50" },
  { key: "bb20", label: "Bollinger 20" },
] as const;

interface Props {
  market: Market;
  symbol: string;
  instruments: Instrument[];
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  onSymbolChange: (s: string) => void;
  analysis?: AnalyzeResponse | null;
}

function ChartPanelBase({
  market,
  symbol,
  instruments,
  timeframe,
  onTimeframeChange,
  onSymbolChange,
  analysis,
}: Props) {
  const [range, setRange] = useState<string | null>(null);
  const [limit, setLimit] = useState<number | undefined>(undefined);
  const [last, setLast] = useState<LastCandle | null>(null);
  const [status, setStatus] = useState<ChartStatus | null>(null);
  const [fs, setFs] = useState(false);

  const [tool, setTool] = useState<Tool>("cursor");
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [pending, setPending] = useState<DrawPt[]>([]);
  const [hover, setHover] = useState<DrawPt | null>(null);
  const [drawTick, setDrawTick] = useState(0);
  const [indicators, setIndicators] = useState<string[]>([]);
  const [showInd, setShowInd] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showVolume, setShowVolume] = useState(true);
  const [api, setApi] = useState<ApiHandle | null>(null);
  const apiReady = api !== null;

  const apiRef = useRef<ApiHandle | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const nextIdRef = useRef(1);
  const lastAtRef = useRef(0);
  const lastBufRef = useRef<LastCandle | null>(null);

  // throttle OHLC legend updates — chart ticks stay smooth in lightweight-charts
  const handleLast = useCallback((c: LastCandle | null) => {
    if (!c) {
      setLast(null);
      return;
    }
    const now = performance.now();
    if (now - lastAtRef.current < 400) {
      lastBufRef.current = c;
      return;
    }
    lastAtRef.current = now;
    lastBufRef.current = null;
    setLast(c);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      const buf = lastBufRef.current;
      if (buf && performance.now() - lastAtRef.current >= 400) {
        lastBufRef.current = null;
        lastAtRef.current = performance.now();
        setLast(buf);
      }
    }, 400);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onFs = () => setFs(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  // redraw drawings when the visible range / scale changes
  useEffect(() => {
    const chart = apiRef.current?.chart;
    if (!chart) return;
    const h = () => setDrawTick((t) => t + 1);
    const ts = chart.timeScale();
    ts.subscribeVisibleTimeRangeChange(h);
    ts.subscribeVisibleLogicalRangeChange(h);
    return () => {
      ts.unsubscribeVisibleTimeRangeChange(h);
      ts.unsubscribeVisibleLogicalRangeChange(h);
    };
  }, [apiReady]);

  // clear drawings that no longer map to the new series
  useEffect(() => {
    setDrawings([]);
    setPending([]);
    setTool("cursor");
  }, [symbol, timeframe]);

  const registerApi = useCallback((h: ApiHandle | null) => {
    apiRef.current = h;
    setApi(h);
    setDrawTick((t) => t + 1);
  }, []);

  const pickRange = useCallback(
    (r: string) => {
      const view = rangeToView(r);
      setRange(r);
      setLimit(view.limit);
      if (view.tf !== timeframe) onTimeframeChange(view.tf);
    },
    [timeframe, onTimeframeChange]
  );

  const pickTf = useCallback(
    (tf: Timeframe) => {
      setRange(null);
      setLimit(undefined);
      onTimeframeChange(tf);
    },
    [onTimeframeChange]
  );

  const displaySymbol = useMemo(() => {
    const base = symbol.split(/[:/]/)[0].toUpperCase();
    return market === "crypto" ? `${base}/USDT` : symbol;
  }, [market, symbol]);

  const change = last ? last.close - last.open : 0;
  const changePct = last && last.open ? (change / last.open) * 100 : 0;
  const up = change >= 0;

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => undefined);
    } else {
      document.exitFullscreen?.().catch(() => undefined);
    }
  };

  const snapshot = () => {
    const chart = apiRef.current?.chart;
    if (!chart) return;
    try {
      const shot = chart.takeScreenshot();
      const a = document.createElement("a");
      a.href = shot.toDataURL("image/png");
      a.download = `${symbol.replace(/[^a-z0-9]+/gi, "-")}-${timeframe}.png`;
      a.click();
    } catch {
      /* screenshot unsupported */
    }
  };

  const undo = () => {
    if (drawings.length > 0) {
      setDrawings((d) => d.slice(0, -1));
      return;
    }
    if (pending.length > 0) {
      setPending([]);
      return;
    }
    setIndicators((xs) => (xs.length > 0 ? xs.slice(0, -1) : xs));
  };

  const toXY = (p: DrawPt): { x: number; y: number } | null => {
    if (!api) return null;
    const x = api.chart.timeScale().timeToCoordinate(p.time as never);
    const y = api.series.priceToCoordinate(p.price);
    if (x == null || y == null) return null;
    return { x, y };
  };

  const fromPointer = (e: React.MouseEvent): DrawPt | null => {
    const el = overlayRef.current;
    const h = apiRef.current;
    if (!el || !h) return null;
    const rect = el.getBoundingClientRect();
    const time = h.chart.timeScale().coordinateToTime(e.clientX - rect.left);
    const price = h.series.coordinateToPrice(e.clientY - rect.top);
    if (time == null || price == null) return null;
    return { time: time as number, price };
  };

  const finishTwo = (points: DrawPt[], type: "trend" | "measure") => {
    if (points.length < 2) return;
    setDrawings((d) => [...d, { id: nextIdRef.current++, type, points }]);
    setPending([]);
  };

  const onOverlayClick = (e: React.MouseEvent) => {
    const pt = fromPointer(e);
    if (!pt) return;
    if (tool === "text" || tool === "note") {
      const text = window.prompt(tool === "text" ? "Label text" : "Note text");
      if (text) {
        setDrawings((d) => [...d, { id: nextIdRef.current++, type: tool, at: pt, text }]);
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
          setDrawings((d) => [...d, { id: nextIdRef.current++, type: tool, points: next }]);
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
    setHover(pt);
    if (tool === "draw" && pending.length > 0) {
      const lastPt = pending[pending.length - 1];
      if (lastPt && lastPt.time !== pt.time) setPending((p) => [...p, pt]);
    }
  };

  const onOverlayUp = () => {
    if (tool !== "draw" || pending.length < 2) return;
    setDrawings((d) => [...d, { id: nextIdRef.current++, type: "draw", points: pending }]);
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

  const previewPts = hover ? [...pending, hover] : pending;

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-panel">
      {/* toolbar row */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <label className="flex items-center gap-1.5 rounded-lg border border-border bg-panel-2 pl-2 pr-1">
          <CoinIcon symbol={symbol} size={18} />
          <select
            value={symbol}
            onChange={(e) => onSymbolChange(e.target.value)}
            className="bg-transparent py-1.5 pr-1 text-sm font-medium text-text outline-none"
            title="Symbol"
          >
            {instruments.map((i) => (
              <option key={i.symbol} value={i.symbol}>
                {market === "crypto"
                  ? `${i.symbol.split(/[:/]/)[0].toUpperCase()}/USDT`
                  : i.display || i.symbol}
              </option>
            ))}
            {instruments.length === 0 && <option value={symbol}>{displaySymbol}</option>}
          </select>
        </label>

        <div className="flex items-center gap-1">
          {QUICK_TFS.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => pickTf(tf)}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                tf === timeframe && range === null
                  ? "bg-bull text-black"
                  : "text-muted hover:bg-panel-2 hover:text-text"
              }`}
            >
              {tf}
            </button>
          ))}
          <select
            value={ALL_TFS.includes(timeframe) && !QUICK_TFS.includes(timeframe) ? timeframe : ""}
            onChange={(e) => e.target.value && pickTf(e.target.value as Timeframe)}
            className="rounded-md border border-border bg-panel-2 px-1.5 py-1.5 text-xs text-muted outline-none"
            title="More timeframes"
          >
            <option value="">▾</option>
            {ALL_TFS.filter((t) => !QUICK_TFS.includes(t)).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div className="ml-auto flex items-center gap-1">
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowInd((v) => !v);
                setShowSettings(false);
              }}
              className={`flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs hover:bg-panel-2 ${
                showInd || indicators.length > 0 ? "text-gold" : "text-muted hover:text-text"
              }`}
              title="Indicators"
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Indicators
              {indicators.length > 0 && (
                <span className="rounded bg-gold/20 px-1 text-[10px] text-gold">
                  {indicators.length}
                </span>
              )}
            </button>
            {showInd && (
              <div className="absolute right-0 top-9 z-30 w-44 rounded-lg border border-border bg-panel-2 p-1 shadow-xl">
                {INDICATOR_OPTS.map((o) => (
                  <button
                    key={o.key}
                    type="button"
                    onClick={() =>
                      setIndicators((xs) =>
                        xs.includes(o.key) ? xs.filter((x) => x !== o.key) : [...xs, o.key]
                      )
                    }
                    className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-xs ${
                      indicators.includes(o.key)
                        ? "bg-gold/15 text-gold"
                        : "text-muted hover:bg-panel hover:text-text"
                    }`}
                  >
                    {o.label}
                    <span>{indicators.includes(o.key) ? "✓" : ""}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setShowInd(true);
              setShowSettings(false);
            }}
            className="rounded-md px-2 py-1.5 font-serif text-xs italic text-muted hover:bg-panel-2 hover:text-text"
            title="Functions"
          >
            ƒx
          </button>
          <button
            type="button"
            onClick={undo}
            disabled={drawings.length === 0 && pending.length === 0 && indicators.length === 0}
            className="rounded-md p-1.5 text-muted hover:bg-panel-2 hover:text-text disabled:opacity-30"
            title="Undo"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowSettings((v) => !v);
                setShowInd(false);
              }}
              className={`rounded-md p-1.5 hover:bg-panel-2 ${
                showSettings ? "text-gold" : "text-muted hover:text-text"
              }`}
              title="Chart settings"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
            {showSettings && (
              <div className="absolute right-0 top-9 z-30 w-44 rounded-lg border border-border bg-panel-2 p-1 shadow-xl">
                <button
                  type="button"
                  onClick={() => setShowGrid((v) => !v)}
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-xs text-muted hover:bg-panel hover:text-text"
                >
                  Grid lines <span>{showGrid ? "✓" : ""}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowVolume((v) => !v)}
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-xs text-muted hover:bg-panel hover:text-text"
                >
                  Volume <span>{showVolume ? "✓" : ""}</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={snapshot}
            className="rounded-md p-1.5 text-muted hover:bg-panel-2 hover:text-text"
            title="Snapshot (PNG)"
          >
            <Camera className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="rounded-md p-1.5 text-muted hover:bg-panel-2 hover:text-text"
            title="Fullscreen"
          >
            <Maximize2 className={`h-3.5 w-3.5 ${fs ? "text-bull" : ""}`} />
          </button>
        </div>
      </div>

      {/* chart body */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* drawing toolbar */}
        <div className="absolute left-2 top-2 z-10 flex max-h-[calc(100%-1rem)] flex-col gap-0.5 overflow-y-auto rounded-lg border border-border bg-panel/90 p-1 backdrop-blur">
          {TOOLS.map(({ key, icon: Icon, label }) => (
            <button
              key={key}
              type="button"
              title={label}
              onClick={() => {
                setTool(key);
                setPending([]);
                setShowInd(false);
                setShowSettings(false);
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
        </div>

        {/* OHLC legend */}
        <div className="pointer-events-none absolute left-12 top-2.5 z-10 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
          <span className="flex items-center gap-1.5 font-medium text-text">
            <CoinIcon symbol={symbol} size={14} />
            {displaySymbol} · {timeframe} · {status?.source ?? "…"}
          </span>
          {last && (
            <span className="flex gap-2 font-mono text-muted tabular-nums">
              <span>O {fmtUsd(last.open)}</span>
              <span>H {fmtUsd(last.high)}</span>
              <span>L {fmtUsd(last.low)}</span>
              <span className={up ? "text-bull" : "text-bear"}>
                C {fmtUsd(last.close)} {up ? "+" : "−"}
                {fmtUsd(Math.abs(change))} ({up ? "+" : "−"}
                {Math.abs(changePct).toFixed(2)}%)
              </span>
            </span>
          )}
        </div>

        <div className="absolute inset-0 pl-10 [&>div]:rounded-none [&>div]:border-0">
          <PriceChart
            market={market}
            symbol={symbol}
            timeframe={timeframe}
            onTimeframeChange={pickTf}
            analysis={analysis}
            onStatusChange={setStatus}
            hideHeader
            limit={limit}
            onLastCandle={handleLast}
            indicators={indicators}
            showGrid={showGrid}
            showVolume={showVolume}
            registerApi={registerApi}
          />
        </div>

        {/* drawings overlay */}
        <svg
          key={drawTick}
          className="pointer-events-none absolute inset-0 z-[5] h-full w-full pl-10"
          aria-hidden
        >
          {drawings.map(renderDrawing)}
          {previewPts.length >= 1 && hover && renderPoly(previewPts, "#d4af37", true)}
        </svg>
        {drawingActive && (
          <div
            ref={overlayRef}
            className="absolute inset-0 z-[6] pl-10"
            style={{ cursor: "crosshair" }}
            onClick={onOverlayClick}
            onMouseMove={onOverlayMove}
            onMouseDown={onOverlayDown}
            onMouseUp={onOverlayUp}
            onMouseLeave={() => {
              setHover(null);
              if (tool === "draw" && pending.length >= 2) {
                setDrawings((d) => [
                  ...d,
                  { id: nextIdRef.current++, type: "draw", points: pending },
                ]);
                setPending([]);
              }
            }}
          />
        )}
      </div>

      {/* bottom row */}
      <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {["1D", "5D", "1M", "3M", "6M", "YTD", "1Y", "All"].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => pickRange(r)}
              className={`rounded px-2 py-1 text-[11px] transition-colors ${
                range === r
                  ? "bg-bull text-black"
                  : "text-muted hover:bg-panel-2 hover:text-text"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] text-muted tabular-nums">
          <Clock />
        </div>
      </div>
    </section>
  );
}

export const ChartPanel = memo(ChartPanelBase);
export default ChartPanel;
