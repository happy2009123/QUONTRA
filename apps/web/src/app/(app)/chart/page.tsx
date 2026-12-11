"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import PriceChart, {
  timeframeSeconds,
  type ApiHandle,
  type ChartStatus,
} from "@/components/PriceChart";
import StrategyPanel from "@/components/StrategyPanel";
import SignalCard from "@/components/SignalCard";
import Watchlist from "@/components/Watchlist";
import { useToast } from "@/components/Toast";
import { Button, StatusDot, inputCls } from "@/components/ui";
import {
  fetchInstrumentsCached,
  fetchMonitors,
  runAnalysis,
  startMonitor,
  stopMonitor,
  type AnalyzeResponse,
} from "@/lib/api";
import type { Market, Timeframe } from "@/lib/types";
import { fmtTime } from "@/lib/format";
import type { LogicalRange, MouseEventParams, Time } from "lightweight-charts";

type Slot = { market: Market; symbol: string };

type ReplayState = {
  active: boolean;
  cursor: number | null;
  start: number;
  end: number;
  playing: boolean;
  speed: number;
};

const IDLE_REPLAY: ReplayState = {
  active: false,
  cursor: null,
  start: 0,
  end: 0,
  playing: false,
  speed: 1,
};

const SPEEDS = [0.5, 1, 2, 4, 8];
const ALL_TF: Timeframe[] = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"];

function ChartInner() {
  const searchParams = useSearchParams();
  const toast = useToast();

  const [slots, setSlots] = useState<Slot[]>([{ market: "crypto", symbol: "BTC" }]);
  const [activeSlot, setActiveSlot] = useState(0);
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");
  const [strategyKey, setStrategyKey] = useState("supertrend");
  const [params, setParams] = useState<Record<string, unknown>>({});
  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [monitorKey, setMonitorKey] = useState<string | null>(null);
  const [chartStatus, setChartStatus] = useState<ChartStatus | null>(null);
  const [layout, setLayout] = useState<1 | 2 | 4>(1);
  const [compareSymbol, setCompareSymbol] = useState("");
  const [compareOptions, setCompareOptions] = useState<string[]>([]);
  const [replay, setReplay] = useState<ReplayState>(IDLE_REPLAY);
  const [range, setRange] = useState<{ first: number; last: number } | null>(null);

  const activeIdx = Math.min(activeSlot, layout - 1, slots.length - 1);
  const market = slots[activeIdx].market;
  const symbol = slots[activeIdx].symbol;

  // --------------------------------------------- deep-link (?market&symbol)
  const initRef = useRef(false);
  useEffect(() => {
    if (initRef.current) return;
    initRef.current = true;
    const m = searchParams.get("market");
    const s = searchParams.get("symbol");
    const st = searchParams.get("strategy");
    setSlots((prev) => {
      const next = [...prev];
      if (m === "crypto" || m === "india" || m === "forex") {
        next[0] = { market: m, symbol: s || next[0].symbol };
      } else if (s) {
        next[0] = { ...next[0], symbol: s };
      }
      return next;
    });
    if (st) setStrategyKey(st);
  }, [searchParams]);

  const exitReplay = useCallback(() => {
    setReplay((r) => (r.active ? IDLE_REPLAY : r));
  }, []);

  // switching the targeted pane invalidates the previous pane's analysis
  useEffect(() => {
    setAnalysis(null);
    setError(null);
  }, [activeIdx]);

  // switching panes/markets invalidates the compare overlay target
  useEffect(() => {
    setCompareSymbol("");
  }, [activeIdx]);

  // compare symbol choices follow the active pane's market
  useEffect(() => {
    let alive = true;
    void fetchInstrumentsCached(market)
      .then((r) => {
        if (alive) setCompareOptions(r.instruments.map((i) => i.symbol));
      })
      .catch(() => {
        if (alive) setCompareOptions([]);
      });
    return () => {
      alive = false;
    };
  }, [market]);

  const compareTarget = useMemo(
    () => (compareSymbol ? { market, symbol: compareSymbol } : null),
    [compareSymbol, market]
  );

  // keep monitor state in sync with the selected market/symbol/strategy/timeframe
  const syncMonitor = useCallback(async () => {
    try {
      const r = await fetchMonitors();
      const t = r.targets.find(
        (x) =>
          x.market === market &&
          x.symbol === symbol &&
          x.strategy === strategyKey &&
          x.timeframe === timeframe
      );
      setMonitorKey(t && typeof t.key === "string" ? t.key : null);
    } catch {
      /* monitor list unavailable — leave state as-is */
    }
  }, [market, symbol, strategyKey, timeframe]);

  useEffect(() => {
    syncMonitor();
  }, [syncMonitor]);

  // combo changed → stop the old monitor so no orphans keep running
  const stopCurrentMonitor = useCallback(() => {
    if (monitorKey) {
      stopMonitor(monitorKey)
        .then(() => toast.info("Previous live monitor stopped"))
        .catch(() => undefined);
      setMonitorKey(null);
    }
  }, [monitorKey, toast]);

  const analyze = useCallback(async () => {
    if (!symbol) return;
    setAnalyzing(true);
    setError(null);
    try {
      const result = await runAnalysis({
        market,
        symbol,
        strategy: strategyKey,
        timeframe,
        params: Object.keys(params).length ? params : undefined,
        htf_timeframes: ["4h", "1D"],
        include_mtf: true,
      });
      setAnalysis(result);
      toast.success(`Analysis complete — ${result.signal.direction}`);
    } catch (e) {
      setAnalysis(null);
      const msg = e instanceof Error ? e.message : "Analysis failed";
      setError(msg);
      toast.error(msg);
    } finally {
      setAnalyzing(false);
    }
  }, [market, symbol, strategyKey, timeframe, params, toast]);

  const toggleMonitor = useCallback(async () => {
    if (monitorKey) {
      try {
        await stopMonitor(monitorKey);
        toast.success("Live monitoring stopped");
      } catch {
        /* already gone */
      }
      setMonitorKey(null);
      return;
    }
    try {
      const r = await startMonitor({
        market,
        symbol,
        strategy: strategyKey,
        timeframe,
        params: Object.keys(params).length ? params : undefined,
      });
      setMonitorKey(r.key);
      toast.success(`Monitoring ${symbol} · ${strategyKey} · ${timeframe}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not start monitor";
      setError(msg);
      toast.error(msg);
    }
  }, [monitorKey, market, symbol, strategyKey, timeframe, params, toast]);

  const onMarketChange = (m: Market) => {
    stopCurrentMonitor();
    exitReplay();
    setCompareSymbol("");
    setSlots((prev) => {
      const next = [...prev];
      next[activeIdx] = { market: m, symbol: "" };
      return next;
    });
    setAnalysis(null);
    setError(null);
    setParams({});
  };

  const onSelectSymbol = (s: string) => {
    stopCurrentMonitor();
    exitReplay();
    setSlots((prev) => {
      const next = [...prev];
      next[activeIdx] = { ...next[activeIdx], symbol: s };
      return next;
    });
    setAnalysis(null);
    setError(null);
    setParams({});
  };

  const onSelectStrategy = (key: string) => {
    if (key !== strategyKey) {
      stopCurrentMonitor();
      setParams({}); // never send the previous strategy's params
      setAnalysis(null);
      setError(null);
    }
    setStrategyKey(key);
  };

  const onSelectTimeframe = useCallback(
    (tf: Timeframe) => {
      if (tf !== timeframe) {
        stopCurrentMonitor();
        setAnalysis(null);
        setError(null);
        exitReplay();
      }
      setTimeframe(tf);
    },
    [timeframe, stopCurrentMonitor, exitReplay]
  );

  // ---------------------------------------------------------------- replay
  const startReplay = () => {
    if (!range) {
      toast.info("Chart data still loading — try again in a moment");
      return;
    }
    const sec = timeframeSeconds(timeframe);
    const start = Math.max(range.first, range.last - sec * 100);
    setReplay({
      active: true,
      cursor: start,
      start,
      end: range.last,
      playing: true,
      speed: 1,
    });
  };

  const stepReplay = (dir: number) => {
    const sec = timeframeSeconds(timeframe);
    setReplay((r) => {
      if (!r.active || r.cursor == null) return r;
      const next = Math.min(r.end, Math.max(r.start, r.cursor + dir * sec));
      return { ...r, cursor: next };
    });
  };

  useEffect(() => {
    if (!replay.playing || !replay.active) return;
    const sec = timeframeSeconds(timeframe);
    const interval = Math.max(40, Math.round(1000 / replay.speed));
    const id = window.setInterval(() => {
      setReplay((r) => {
        if (!r.playing || r.cursor == null) return r;
        const next = r.cursor + sec;
        if (next >= r.end) return { ...r, cursor: r.end, playing: false };
        return { ...r, cursor: next };
      });
    }, interval);
    return () => window.clearInterval(id);
  }, [replay.playing, replay.active, replay.speed, timeframe]);

  const handleCandlesLoaded = useCallback((first: number, last: number) => {
    setRange({ first, last });
  }, []);

  // -------------------------------------------------------------- layout
  const changeLayout = (n: 1 | 2 | 4) => {
    setLayout(n);
    if (n <= slots.length) return;
    const fillMarket = market;
    // placeholder cells immediately → correct grid shape this frame
    setSlots((prev) => {
      const next = [...prev];
      while (next.length < n) next.push({ market: fillMarket, symbol: "" });
      return next;
    });
    void fetchInstrumentsCached(fillMarket)
      .then((r) => {
        setSlots((prev) => {
          const next = [...prev];
          const used = new Set(next.map((s) => s.symbol));
          for (let k = 0; k < next.length; k++) {
            if (next[k].symbol) continue;
            const pick =
              r.instruments.find((i) => !used.has(i.symbol))?.symbol ??
              r.instruments[0]?.symbol ??
              "";
            if (pick) {
              next[k] = { ...next[k], symbol: pick };
              used.add(pick);
            }
          }
          return next;
        });
      })
      .catch(() => {
        /* placeholders stay — user picks from the watchlist */
      });
  };

  // ------------------------------------------- multi-chart sync (scroll+xhair)
  // handles live in state (not a ref) so register callbacks can be created
  // during render without tripping react-hooks/refs
  const [handles, setHandles] = useState<(ApiHandle | null)[]>([]);
  const syncingRef = useRef(false);

  // stable per-pane register callbacks so memo(PriceChart) actually hits —
  // an inline arrow would change identity every render and re-render all panes
  const regFns = useMemo(() => {
    const make = (k: number) => (h: ApiHandle | null) => {
      setHandles((prev) => {
        const next = [...prev];
        next[k] = h;
        return next;
      });
    };
    return [make(0), make(1), make(2), make(3)];
  }, []);

  useEffect(() => {
    if (layout < 2) return;
    const hs = handles
      .slice(0, layout)
      .filter((h): h is ApiHandle => Boolean(h));
    if (hs.length < 2) return;
    const offs: (() => void)[] = [];
    for (const h of hs) {
      const onRange = (lr: LogicalRange | null) => {
        if (!lr || syncingRef.current) return;
        syncingRef.current = true;
        try {
          for (const o of hs) {
            if (o === h) continue;
            try {
              o.chart.timeScale().setVisibleLogicalRange(lr);
            } catch {
              /* chart tearing down */
            }
          }
        } finally {
          syncingRef.current = false;
        }
      };
      h.chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
      offs.push(() => {
        try {
          h.chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
        } catch {
          /* chart gone */
        }
      });

      const onCross = (param: MouseEventParams) => {
        if (syncingRef.current) return;
        const t = param.time;
        syncingRef.current = true;
        try {
          for (const o of hs) {
            if (o === h) continue;
            try {
              if (t == null) {
                o.chart.clearCrosshairPosition();
                continue;
              }
              const data = o.series.data() as { time: Time; close?: number }[];
              const p = data.find((d) => d.time === t);
              if (p && typeof p.close === "number") {
                o.chart.setCrosshairPosition(p.close, t, o.series);
              } else {
                o.chart.clearCrosshairPosition();
              }
            } catch {
              /* ignore individual chart errors */
            }
          }
        } finally {
          syncingRef.current = false;
        }
      };
      h.chart.subscribeCrosshairMove(onCross);
      offs.push(() => {
        try {
          h.chart.unsubscribeCrosshairMove(onCross);
        } catch {
          /* ignore */
        }
      });
    }
    return () => offs.forEach((f) => f());
  }, [layout, handles]);

  // ------------------------------------------------------------- hotkeys
  const keyCtxRef = useRef({
    timeframe,
    replayActive: replay.active,
    onSelectTimeframe,
    stepReplay,
    changeLayout,
    exitReplay,
  });
  useEffect(() => {
    keyCtxRef.current = {
      timeframe,
      replayActive: replay.active,
      onSelectTimeframe,
      stepReplay,
      changeLayout,
      exitReplay,
    };
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      )
        return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector("[data-palette-overlay]")) return;
      const ctx = keyCtxRef.current;
      if (e.key === "[") {
        const idx = ALL_TF.indexOf(ctx.timeframe);
        if (idx > 0) ctx.onSelectTimeframe(ALL_TF[idx - 1]);
      } else if (e.key === "]") {
        const idx = ALL_TF.indexOf(ctx.timeframe);
        if (idx >= 0 && idx < ALL_TF.length - 1) ctx.onSelectTimeframe(ALL_TF[idx + 1]);
      } else if (ctx.replayActive) {
        if (e.key === " ") {
          e.preventDefault();
          setReplay((r) => ({ ...r, playing: !r.playing }));
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          ctx.stepReplay(1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          ctx.stepReplay(-1);
        } else if (e.key === "r" || e.key === "R") {
          setReplay((r) =>
            r.cursor != null ? { ...r, cursor: r.start, playing: false } : r
          );
        }
      } else if (e.shiftKey && (e.key === "1" || e.key === "!")) {
        ctx.changeLayout(1);
      } else if (e.shiftKey && (e.key === "2" || e.key === "@")) {
        ctx.changeLayout(2);
      } else if (e.shiftKey && (e.key === "4" || e.key === "$")) {
        ctx.changeLayout(4);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const gridCls =
    layout === 1
      ? "h-[46vh] min-h-[320px] shrink-0 lg:h-[52vh]"
      : layout === 2
        ? "grid h-[64vh] min-h-[400px] shrink-0 grid-cols-1 gap-2 lg:grid-cols-2"
        : "grid h-[70vh] min-h-[440px] shrink-0 grid-cols-1 gap-2 sm:grid-cols-2";

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3 lg:flex-row">
      {/* watchlist */}
      <div className="w-full shrink-0 lg:w-72 lg:min-w-0">
        <div className="h-64 lg:h-full">
          <Watchlist
            market={market}
            onMarketChange={onMarketChange}
            selected={symbol}
            onSelect={onSelectSymbol}
          />
        </div>
      </div>

      {/* chart + signal column */}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {/* toolbar: layout · compare · replay */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-border bg-panel p-1">
            {([1, 2, 4] as const).map((n) => (
              <button
                key={n}
                onClick={() => changeLayout(n)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  layout === n
                    ? "bg-gold text-black shadow-[0_1px_3px_rgba(0,0,0,0.4)]"
                    : "text-muted hover:text-text"
                }`}
              >
                {n === 1 ? "Single" : n === 2 ? "Dual" : "Quad"}
              </button>
            ))}
          </div>

          <select
            value={compareSymbol}
            onChange={(e) => setCompareSymbol(e.target.value)}
            className={`${inputCls} py-1.5 text-xs`}
            title="Overlay a second symbol (rebased to 100)"
          >
            <option value="">Compare…</option>
            {compareOptions
              .filter((s) => s !== symbol)
              .map((s) => (
                <option key={s} value={s}>
                  vs {s}
                </option>
              ))}
          </select>

          {!replay.active ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={!range}
              onClick={startReplay}
            >
              Bar replay
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gold/40 bg-gold/5 px-2 py-1">
              <Button
                size="sm"
                variant="gold"
                onClick={() => setReplay((r) => ({ ...r, playing: !r.playing }))}
              >
                {replay.playing ? "Pause" : "Play"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => stepReplay(-1)}>
                Step −1
              </Button>
              <Button size="sm" variant="ghost" onClick={() => stepReplay(1)}>
                Step +1
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setReplay((r) => ({ ...r, cursor: r.start, playing: false }))}
              >
                Reset
              </Button>
              <input
                type="range"
                min={replay.start}
                max={Math.max(replay.end, replay.start + 1)}
                value={replay.cursor ?? replay.start}
                onChange={(e) =>
                  setReplay((r) => ({
                    ...r,
                    cursor: Number(e.target.value),
                    playing: false,
                  }))
                }
                className="w-32 accent-gold"
              />
              <select
                value={replay.speed}
                onChange={(e) =>
                  setReplay((r) => ({ ...r, speed: Number(e.target.value) }))
                }
                className={`${inputCls} py-1 text-[11px]`}
              >
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}x
                  </option>
                ))}
              </select>
              <span className="font-mono text-[11px] text-gold">
                {replay.cursor != null ? fmtTime(replay.cursor) : "—"}
              </span>
              <Button size="sm" variant="danger" onClick={exitReplay}>
                Exit
              </Button>
            </div>
          )}

          <span className="ml-auto hidden text-[11px] text-muted sm:block">
            {layout > 1
              ? "synced crosshairs & scroll · click a pane to target it"
              : "[ ] timeframe · Shift+1/2/4 layout"}
          </span>
        </div>

        <div className={gridCls}>
          {slots.slice(0, layout).map((s, i) => (
            <div
              key={i}
              onClick={() => setActiveSlot(i)}
              className={`relative h-full min-h-0 rounded-lg border transition-colors ${
                activeIdx === i
                  ? "border-gold/60 shadow-[0_0_0_1px_rgba(212,175,55,0.15)]"
                  : "border-border/40 hover:border-border"
              }`}
            >
              {s && s.symbol ? (
                <PriceChart
                  market={s.market}
                  symbol={s.symbol}
                  timeframe={timeframe}
                  onTimeframeChange={onSelectTimeframe}
                  analysis={i === activeIdx ? analysis : null}
                  onStatusChange={i === activeIdx ? setChartStatus : undefined}
                  hideHeader={layout > 1}
                  replayTo={replay.active ? replay.cursor : null}
                  compare={i === activeIdx ? compareTarget : null}
                  onCandlesLoaded={i === activeIdx ? handleCandlesLoaded : undefined}
                  registerApi={regFns[i]}
                />
              ) : (
                <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-panel px-4 text-center text-sm text-muted">
                  Pick an instrument from the watchlist for this pane
                </div>
              )}
              {layout > 1 && s && s.symbol && (
                <span className="pointer-events-none absolute left-2 top-2 rounded border border-border bg-panel/90 px-1.5 py-0.5 text-[10px] font-medium">
                  {s.symbol} <span className="text-muted">{s.market}</span>
                </span>
              )}
            </div>
          ))}
        </div>

        {error && (
          <div className="rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
            {error}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {analysis ? (
            <SignalCard analysis={analysis} />
          ) : (
            <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-border bg-panel px-6 text-center text-sm text-muted">
              {analyzing
                ? "Investigating chart with the selected strategy…"
                : symbol
                  ? "No analysis yet — press “Run AI analysis” to investigate this chart."
                  : "Choose an instrument, a strategy and a timeframe."}
            </div>
          )}
        </div>
      </div>

      {/* strategy panel */}
      <div className="w-full shrink-0 lg:w-80">
        <div className="h-auto lg:h-full">
          <div className="flex h-full flex-col gap-3">
            <StrategyPanel
              selected={strategyKey}
              onSelect={onSelectStrategy}
              timeframe={timeframe}
              onTimeframeChange={onSelectTimeframe}
              customParams={params}
              onParamsChange={setParams}
              onAnalyze={analyze}
              analyzing={analyzing}
              canRun={Boolean(symbol)}
              monitorActive={monitorKey !== null}
              onToggleMonitor={toggleMonitor}
              market={market}
              symbol={symbol}
            />
            {chartStatus && (
              <div className="rounded-xl border border-border bg-panel px-4 py-3 text-[11px]">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-medium uppercase tracking-wider text-muted">Feed</span>
                  <span
                    className={`flex items-center gap-1.5 ${
                      chartStatus.wsConnected ? "text-bull" : "text-muted"
                    }`}
                  >
                    <StatusDot tone={chartStatus.wsConnected ? "bull" : "gold"} />
                    {chartStatus.wsConnected ? "streaming" : "polling"}
                  </span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-muted">Source</span>
                  <span className="text-text">{chartStatus.source ?? "—"}</span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-muted">Candles</span>
                  <span className="font-mono text-text">{chartStatus.candleCount}</span>
                </div>
                <div className="flex justify-between py-0.5">
                  <span className="text-muted">Data freshness</span>
                  <span className={chartStatus.stale ? "text-bear" : "text-bull"}>
                    {chartStatus.stale ? "STALE" : "fresh"}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ChartPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center text-sm text-muted">
          Loading chart…
        </div>
      }
    >
      <ChartInner />
    </Suspense>
  );
}
