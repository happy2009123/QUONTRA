"use client";

import { useEffect, useState } from "react";
import { Loader2, Play, SlidersHorizontal, Square } from "lucide-react";
import { fetchStrategies, type StrategiesResponse } from "@/lib/api";
import type { Timeframe } from "@/lib/types";

const ALL_TIMEFRAMES: Timeframe[] = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"];

interface Props {
  selected: string;
  onSelect: (key: string, name: string) => void;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  customParams: Record<string, unknown>;
  onParamsChange: (params: Record<string, unknown>) => void;
  onAnalyze: () => void;
  analyzing: boolean;
  canRun?: boolean;
  monitorActive: boolean;
  onToggleMonitor: () => void;
  /** market/symbol context — enables per-market recommendations + default */
  market?: string;
  symbol?: string;
}

export default function StrategyPanel({
  selected,
  onSelect,
  timeframe,
  onTimeframeChange,
  onParamsChange,
  onAnalyze,
  analyzing,
  canRun = true,
  monitorActive,
  onToggleMonitor,
  market,
  symbol,
}: Props) {
  const [data, setData] = useState<StrategiesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<string>("");
  const [showParams, setShowParams] = useState(false);
  const [paramsText, setParamsText] = useState("");
  const [paramsError, setParamsError] = useState<string | null>(null);

  useEffect(() => {
    fetchStrategies(market, symbol)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [market, symbol]);

  const strategies = data?.strategies ?? [];
  const categories = data?.categories ?? [];
  const marketRec = data?.market_recommended ?? [];
  const filtered = category ? strategies.filter((s) => s.category === category) : strategies;
  // per-market validated first, then cross-market recommended, then the rest
  const ordered = [...filtered].sort((a, b) => {
    const ra = a.market_recommended ? 0 : a.recommended ? 1 : 2;
    const rb = b.market_recommended ? 0 : b.recommended ? 1 : 2;
    return ra - rb || a.name.localeCompare(b.name);
  });
  const current = strategies.find((s) => s.key === selected);

  // default to the market's top validated strategy on first load / when the
  // market or symbol context changes (never fights a manual pick afterwards)
  useEffect(() => {
    if (!data || marketRec.length === 0) return;
    if (!marketRec.includes(selected)) {
      const top = strategies.find((s) => s.key === marketRec[0]);
      if (top) onSelect(top.key, top.name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, market, symbol]);

  // keep the selected strategy inside the active category filter
  useEffect(() => {
    if (data && filtered.length > 0 && !filtered.some((s) => s.key === selected)) {
      onSelect(filtered[0].key, filtered[0].name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, data]);

  // only offer timeframes the selected strategy declares
  const allowedTfs = current?.timeframes?.length ? current.timeframes : ALL_TIMEFRAMES;

  useEffect(() => {
    if (current?.timeframes?.length && !current.timeframes.includes(timeframe)) {
      onTimeframeChange(current.timeframes[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.key]);

  useEffect(() => {
    if (current?.default_params) {
      setParamsText(JSON.stringify(current.default_params, null, 2));
    }
  }, [current?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyParams = () => {
    try {
      const parsed = JSON.parse(paramsText || "{}");
      onParamsChange(parsed);
      setParamsError(null);
      setShowParams(false);
    } catch {
      setParamsError("Invalid JSON — fix parameters before analyzing.");
    }
  };

  if (error) {
    return (
      <div className="rounded-lg border border-bear/40 bg-panel p-4 text-sm text-bear">
        Strategy service unavailable: {error}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col rounded-lg border border-border bg-panel">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-medium text-gold">Strategy Engine</h2>
        <p className="mt-0.5 text-[11px] text-muted">
          Select a strategy — QUONTRA investigates the chart independently.
        </p>
      </div>

      <div className="border-b border-border px-4 py-3">
        <label className="mb-1.5 block text-[10px] uppercase tracking-wider text-muted">
          Strategy category
        </label>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="w-full rounded border border-border bg-panel-2 px-2.5 py-2 text-sm outline-none focus:border-gold"
        >
          <option value="">All categories ({categories.length})</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <label className="mb-1.5 mt-3 block text-[10px] uppercase tracking-wider text-muted">
          Strategy
        </label>
        <select
          value={selected}
          onChange={(e) => {
            const s = strategies.find((x) => x.key === e.target.value);
            onSelect(e.target.value, s?.name ?? e.target.value);
          }}
          className="w-full rounded border border-border bg-panel-2 px-2.5 py-2 text-sm outline-none focus:border-gold"
        >
          {ordered.map((s) => (
            <option key={s.key} value={s.key}>
              {s.market_recommended ? "★★ " : s.recommended ? "★ " : ""}
              {s.category} · {s.name}
            </option>
          ))}
        </select>

        {current && (
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            {current.description}
          </p>
        )}
        {current?.market_recommended ? (
          <span className="mt-2 inline-flex items-center gap-1 rounded border border-gold/50 bg-gold/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-gold">
            ★★ Top strategy for this market — validated on 2000-bar backtests
          </span>
        ) : current?.recommended ? (
          <span className="mt-2 inline-flex items-center gap-1 rounded border border-gold/40 bg-gold/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-gold">
            ★ Recommended — validated across 5 markets
          </span>
        ) : null}

        <label className="mb-1.5 mt-3 block text-[10px] uppercase tracking-wider text-muted">
          Timeframe
        </label>
        <div className="flex flex-wrap gap-1">
          {allowedTfs.map((tf) => (
            <button
              key={tf}
              onClick={() => onTimeframeChange(tf)}
              className={`rounded px-2 py-1 text-[11px] transition-colors ${
                tf === timeframe
                  ? "bg-gold text-black"
                  : "border border-border text-muted hover:text-text"
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="mt-3 flex gap-2">
          <button
            onClick={() => setShowParams((v) => !v)}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] transition-colors ${
              showParams
                ? "border-gold/50 text-gold"
                : "border-border text-muted hover:border-gold/50 hover:text-gold"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Parameters
          </button>
        </div>

        {showParams && (
          <div className="mt-2">
            <textarea
              value={paramsText}
              onChange={(e) => setParamsText(e.target.value)}
              rows={8}
              spellCheck={false}
              className="w-full rounded border border-border bg-panel-2 p-2 font-mono text-[11px] outline-none focus:border-gold"
            />
            {paramsError && <p className="mt-1 text-[11px] text-bear">{paramsError}</p>}
            <button
              onClick={applyParams}
              className="mt-1.5 rounded border border-gold/50 px-2.5 py-1 text-[11px] text-gold hover:bg-gold/10"
            >
              Apply parameters
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-border p-4">
        <button
          onClick={onAnalyze}
          disabled={analyzing || !canRun}
          className="flex items-center justify-center gap-2 rounded-lg bg-gold py-2.5 text-sm font-medium text-black transition-colors hover:bg-gold/90 disabled:cursor-not-allowed disabled:opacity-50"
          title={canRun ? undefined : "Select an instrument from the watchlist first"}
        >
          {analyzing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Analyzing chart…
            </>
          ) : (
            <>
              <Play className="h-4 w-4" />
              Run AI analysis
            </>
          )}
        </button>
        {!canRun && (
          <p className="text-center text-[11px] text-muted">
            Select an instrument from the watchlist first.
          </p>
        )}
        <button
          onClick={onToggleMonitor}
          className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-medium transition-colors ${
            monitorActive
              ? "border-bear/60 bg-bear/10 text-bear hover:bg-bear/20"
              : "border-border text-muted hover:border-gold/50 hover:text-gold"
          }`}
        >
          {monitorActive ? (
            <>
              <Square className="h-3 w-3" />
              Stop live monitoring
            </>
          ) : (
            <>
              <Play className="h-3 w-3" />
              Start live monitoring
            </>
          )}
        </button>
      </div>
    </div>
  );
}
