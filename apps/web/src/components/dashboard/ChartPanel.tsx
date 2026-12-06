"use client";

import { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Calendar,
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
import PriceChart, { type ChartStatus, type LastCandle } from "@/components/PriceChart";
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

function ytdSec(): number {
  const jan1 = new Date(new Date().getFullYear(), 0, 1).getTime();
  return Math.max(86_400, Date.now() - jan1);
}

/** Pick the smallest timeframe that fits the range inside the 1500-bar API cap. */
function rangeToView(range: string): { tf: Timeframe; limit: number } {
  const sec = range === "YTD" ? ytdSec() : RANGE_SEC[range];
  for (const tf of ALL_TFS) {
    const bars = Math.ceil(sec / TF_SEC[tf]);
    if (bars >= 20 && bars <= 1200) return { tf, limit: bars };
  }
  return { tf: "1W", limit: 1200 };
}

interface Props {
  market: Market;
  symbol: string;
  instruments: Instrument[];
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  onSymbolChange: (s: string) => void;
  analysis?: AnalyzeResponse | null;
}

export function ChartPanel({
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
  const [clock, setClock] = useState("");
  const [tz, setTz] = useState("");
  const [fs, setFs] = useState(false);

  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setClock(
        d.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        })
      );
      try {
        setTz(
          new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
            .formatToParts(d)
            .find((p) => p.type === "timeZoneName")?.value ?? "UTC"
        );
      } catch {
        setTz("UTC");
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onFs = () => setFs(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const pickRange = (r: string) => {
    const view = rangeToView(r);
    setRange(r);
    setLimit(view.limit);
    if (view.tf !== timeframe) onTimeframeChange(view.tf);
  };

  const pickTf = (tf: Timeframe) => {
    setRange(null);
    setLimit(undefined);
    onTimeframeChange(tf);
  };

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

  const tools = [
    { icon: MousePointer2, label: "Cursor" },
    { icon: Crosshair, label: "Crosshair" },
    { icon: TrendingUp, label: "Trend line" },
    { icon: PenLine, label: "Draw" },
    { icon: Type, label: "Text" },
    { icon: Ruler, label: "Measure" },
    { icon: Spline, label: "Path" },
    { icon: StickyNote, label: "Note" },
  ];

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
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted hover:bg-panel-2 hover:text-text"
            title="Indicators"
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Indicators
          </button>
          <button
            type="button"
            className="rounded-md px-2 py-1.5 font-serif text-xs italic text-muted hover:bg-panel-2 hover:text-text"
            title="Functions"
          >
            ƒx
          </button>
          <button
            type="button"
            className="rounded-md p-1.5 text-muted hover:bg-panel-2 hover:text-text"
            title="Undo"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className="rounded-md p-1.5 text-muted hover:bg-panel-2 hover:text-text"
            title="Chart settings"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className="rounded-md p-1.5 text-muted hover:bg-panel-2 hover:text-text"
            title="Snapshot"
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
      <div className="relative flex min-h-0 flex-1">
        {/* drawing toolbar */}
        <div className="absolute left-2 top-2 z-10 flex flex-col gap-0.5 rounded-lg border border-border bg-panel/90 p-1 backdrop-blur">
          {tools.map(({ icon: Icon, label }) => (
            <button
              key={label}
              type="button"
              title={label}
              className="rounded p-1.5 text-muted/80 transition-colors hover:bg-panel-2 hover:text-text"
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
            onLastCandle={setLast}
          />
        </div>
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
          <span
            className="ml-1 rounded p-1 text-muted hover:bg-panel-2 hover:text-text"
            title="Calendar"
          >
            <Calendar className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] text-muted tabular-nums">
          <span>
            {clock} <span className="text-muted/70">({tz})</span>
          </span>
        </div>
      </div>
    </section>
  );
}
