"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import PriceChart, {
  sameDrawings,
  timeframeSeconds,
  type ApiHandle,
  type ChartStatus,
  type ChartType,
  type Drawing,
  type ScaleMode,
} from "@/components/PriceChart";
import StrategyPanel from "@/components/StrategyPanel";
import SignalCard from "@/components/SignalCard";
import Watchlist from "@/components/Watchlist";
import IndicatorDialog from "@/components/IndicatorDialog";
import { useToast } from "@/components/Toast";
import { Button, StatusDot, inputCls } from "@/components/ui";
import {
  createAlert,
  deleteAlert,
  fetchAlerts,
  fetchInstrumentsCached,
  fetchMonitors,
  runAnalysis,
  startMonitor,
  stopMonitor,
  type Alert,
  type AnalyzeResponse,
} from "@/lib/api";
import type { Instrument, Market, Timeframe } from "@/lib/types";
import type { IndicatorInst } from "@/lib/indicators";
import { fmtPrice, fmtTime } from "@/lib/format";
import type { MouseEventParams, Time } from "lightweight-charts";
type Slot = { market: Market; symbol: string };

const NO_INDICATORS: IndicatorInst[] = [];
const EMPTY_DRAWINGS: Drawing[] = [];

type WorkspaceSettings = {
  autoscale?: boolean;
  watermark?: boolean;
  countdown?: boolean;
  grid?: boolean;
  volume?: boolean;
  /** legacy boolean = on/off; new builds store tri-state 0 | 1 | 2 */
  magnet?: boolean | 0 | 1 | 2;
};

const HELP_ROWS: [string, string][] = [
  ["[ ]", "Prev / next timeframe"],
  ["Shift+1 / 2 / 4", "Layout 1 / 2 / 4 charts"],
  ["/", "Symbol search"],
  ["a", "Run AI analysis"],
  ["m", "Magnet off → normal → strong"],
  ["g", "Toggle grid"],
  ["r", "Reset replay (in replay)"],
  ["Esc", "Exit tool / deselect"],
  ["Del", "Remove selected drawing"],
  ["Ctrl+Z", "Undo drawing"],
  ["Ctrl+Shift+Z", "Redo drawing"],
  ["Ctrl+C / V", "Copy / paste drawing"],
  ["Double-click", "Edit text drawing"],
  ["Right-click", "Drawing menu (style, lock…)"],
  ["?", "This help"],
];
type WorkspaceDoc = {
  v: number;
  chartType?: ChartType;
  scaleMode?: ScaleMode;
  settings?: WorkspaceSettings;
  indicators?: IndicatorInst[][];
  drawings?: Drawing[][];
  layout?: 1 | 2 | 4;
};

/** tolerate drafts written by older builds (legacy "draw" tool / missing points) */
const sanitizeDrawings = (list: Drawing[][]): Drawing[][] =>
  list.map((pane) =>
    Array.isArray(pane)
      ? pane
          .filter(
            (d): d is Drawing =>
              Boolean(d) && typeof d.type === "string" && Array.isArray(d.points),
          )
          .map((d) =>
            d.type === ("draw" as Drawing["type"])
              ? { ...d, type: "brush" as const }
              : d,
          )
      : [],
  );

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
  const [indByPane, setIndByPane] = useState<IndicatorInst[][]>([]);
  const [indOpen, setIndOpen] = useState(false);
  const [chartType, setChartType] = useState<ChartType>("candles");
  const [scaleMode, setScaleMode] = useState<ScaleMode>("normal");
  const [autoscale, setAutoscale] = useState(true);
  const [showWatermark, setShowWatermark] = useState(true);
  const [showCountdown, setShowCountdown] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showVolume, setShowVolume] = useState(true);
  const [gearOpen, setGearOpen] = useState(false);
  const [magnet, setMagnet] = useState<0 | 1 | 2>(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const [drawingsByPane, setDrawingsByPane] = useState<Drawing[][]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [symQuery, setSymQuery] = useState("");
  const [symResults, setSymResults] = useState<Instrument[]>([]);
  const [symOpen, setSymOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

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
      if (m === "crypto" || m === "india" || m === "forex" || m === "indices") {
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

  // ------------------------------------------ workspace persistence (localStorage)
  const wsKey = `quontra_chart_v1:${market}:${symbol}:${timeframe}`;

  // restore this workspace (declared before the save effect so a fresh
  // mount loads first, then the debounced save persists the loaded state)
  useEffect(() => {
    let doc: WorkspaceDoc | null = null;
    try {
      const raw = localStorage.getItem(wsKey);
      if (raw) doc = JSON.parse(raw) as WorkspaceDoc;
    } catch {
      doc = null;
    }
    if (doc && doc.v === 1) {
      if (doc.chartType) setChartType(doc.chartType);
      if (doc.scaleMode) setScaleMode(doc.scaleMode);
      if (doc.settings) {
        setAutoscale(doc.settings.autoscale ?? true);
        setShowWatermark(doc.settings.watermark ?? true);
        setShowCountdown(doc.settings.countdown ?? true);
        setShowGrid(doc.settings.grid ?? true);
        setShowVolume(doc.settings.volume ?? true);
        {
          const m = doc.settings.magnet;
          setMagnet(typeof m === "number" ? (m as 0 | 1 | 2) : m ? 1 : 0);
        }
      }
      if (Array.isArray(doc.indicators)) setIndByPane(doc.indicators);
      setDrawingsByPane(
        Array.isArray(doc.drawings) ? sanitizeDrawings(doc.drawings) : [],
      );
      if (doc.layout === 1 || doc.layout === 2 || doc.layout === 4) {
        setLayout(doc.layout);
      }
    } else {
      setDrawingsByPane([]);
    }
  }, [wsKey]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      try {
        const doc: WorkspaceDoc = {
          v: 1,
          chartType,
          scaleMode,
          settings: {
            autoscale,
            watermark: showWatermark,
            countdown: showCountdown,
            grid: showGrid,
            volume: showVolume,
            magnet,
          },
          indicators: indByPane,
          drawings: drawingsByPane,
          layout,
        };
        localStorage.setItem(wsKey, JSON.stringify(doc));
      } catch {
        /* storage full or blocked — drawings stay session-local */
      }
    }, 400);
    return () => window.clearTimeout(t);
  }, [
    wsKey,
    chartType,
    scaleMode,
    autoscale,
    showWatermark,
    showCountdown,
    showGrid,
    showVolume,
    magnet,
    indByPane,
    drawingsByPane,
    layout,
  ]);

  const handleDrawings = useCallback((i: number, d: Drawing[]) => {
    setDrawingsByPane((prev) => {
      const next = [...prev];
      while (next.length <= i) next.push(EMPTY_DRAWINGS);
      if (sameDrawings(next[i] ?? [], d)) return prev;
      next[i] = d;
      return next;
    });
  }, []);
  // fixed identities so PriceChart's adopt-effect never loops
  const drawCallbacks = useMemo(
    () =>
      [0, 1, 2, 3].map((i) => (d: Drawing[]) => handleDrawings(i, d)),
    [handleDrawings],
  );

  // ------------------------------------------------------- alerts (chart lines)
  const loadAlerts = useCallback(async () => {
    try {
      const r = await fetchAlerts();
      setAlerts(r.alerts);
    } catch {
      /* unauthenticated or offline — lines simply stay hidden */
    }
  }, []);
  useEffect(() => {
    void loadAlerts();
    const t = window.setInterval(() => void loadAlerts(), 60_000);
    return () => window.clearInterval(t);
  }, [loadAlerts]);

  const chartAlerts = useMemo(
    () =>
      alerts
        .filter(
          (a) =>
            a.market === market &&
            a.symbol === symbol &&
            a.status === "active" &&
            (a.condition === "above" || a.condition === "below"),
        )
        .map((a) => ({
          id: a.id,
          price: a.price,
          condition: a.condition as "above" | "below",
        })),
    [alerts, market, symbol],
  );

  const handleRequestAlert = useCallback(
    async (price: number, condition: "above" | "below") => {
      try {
        await createAlert({ market, symbol, condition, price });
        toast.success(`Alert set: ${symbol} ${condition} ${fmtPrice(price)}`);
        void loadAlerts();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not create alert");
      }
    },
    [market, symbol, toast, loadAlerts],
  );

  const handleRemoveAlert = useCallback(
    async (id: string) => {
      try {
        await deleteAlert(id);
        toast.success("Alert removed");
        void loadAlerts();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not remove alert");
      }
    },
    [toast, loadAlerts],
  );

  // ------------------------------------------------------ symbol search (/)
  // global catalog: search every market at once (TradingView-style)
  const [allInstruments, setAllInstruments] = useState<Instrument[]>([]);
  useEffect(() => {
    let alive = true;
    const markets: Market[] = ["crypto", "india", "forex", "indices"];
    Promise.all(markets.map((m) => fetchInstrumentsCached(m)))
      .then((rs) => {
        if (alive) setAllInstruments(rs.flatMap((r) => r.instruments));
      })
      .catch(() => {
        if (alive) setAllInstruments([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const q = symQuery.trim().toLowerCase();
    if (!q) {
      setSymResults([]);
      return;
    }
    let alive = true;
    const t = window.setTimeout(() => {
      if (!alive) return;
      const hits = allInstruments.filter(
        (i) =>
          i.symbol.toLowerCase().includes(q) ||
          i.display.toLowerCase().includes(q),
      );
      // current market's symbols first
      hits.sort(
        (a, b) =>
          (a.market === market ? 0 : 1) - (b.market === market ? 0 : 1),
      );
      setSymResults(hits);
    }, 80);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [symQuery, allInstruments, market]);

  const pickSymbol = useCallback(
    (ins: Instrument) => {
      setSlots((prev) => {
        const next = [...prev];
        next[activeIdx] = { market: ins.market, symbol: ins.symbol };
        return next;
      });
      setSymQuery("");
      setSymOpen(false);
    },
    [activeIdx],
  );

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
    analyze,
  });
  useEffect(() => {
    keyCtxRef.current = {
      timeframe,
      replayActive: replay.active,
      onSelectTimeframe,
      stepReplay,
      changeLayout,
      exitReplay,
      analyze,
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
      if (document.querySelector("[data-palette-overlay]")) {
        if (e.key === "Escape" || e.key === "?") setHelpOpen(false);
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setHelpOpen((o) => !o);
        return;
      }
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
      } else if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
        setSymOpen(true);
      } else if (e.key === "a" || e.key === "A") {
        void ctx.analyze();
      } else if (e.key === "m" || e.key === "M") {
        setMagnet((v) => ((v + 1) % 3) as 0 | 1 | 2);
      } else if (e.key === "g" || e.key === "G") {
        setShowGrid((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Esc closes the shortcut-help overlay
  useEffect(() => {
    if (!helpOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHelpOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [helpOpen]);

  const gridCls =
    layout === 1
      ? "flex min-h-[320px] flex-1 flex-col"
      : layout === 2
        ? "grid min-h-[360px] flex-1 grid-cols-1 gap-2 lg:grid-cols-2"
        : "grid min-h-[420px] flex-1 grid-cols-1 gap-2 sm:grid-cols-2";

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto p-3 lg:flex-row">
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
        {/* toolbar: search · layout · compare · replay */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <input
              ref={searchRef}
              value={symQuery}
              onChange={(e) => {
                setSymQuery(e.target.value);
                setSymOpen(true);
              }}
              onFocus={() => setSymOpen(true)}
              onBlur={() => window.setTimeout(() => setSymOpen(false), 150)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && symResults[0]) {
                  e.preventDefault();
                  pickSymbol(symResults[0]);
                } else if (e.key === "Escape") {
                  setSymOpen(false);
                  setSymQuery("");
                }
              }}
              placeholder="Search all markets…  /"
              className={`${inputCls} w-44 py-1.5 text-xs`}
              title="Symbol search — all markets (/)"
            />
            {symOpen && symQuery.trim() !== "" && (
              <div className="absolute left-0 top-full z-40 mt-1 max-h-64 w-72 overflow-y-auto rounded-lg border border-border bg-panel shadow-xl">
                {symResults.length === 0 && (
                  <div className="px-2 py-2 text-[11px] text-muted">
                    No matches in any market
                  </div>
                )}
                {symResults.slice(0, 12).map((ins) => (
                  <button
                    key={`${ins.market}:${ins.symbol}`}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pickSymbol(ins)}
                    className="flex w-full items-center justify-between px-2 py-1.5 text-left text-xs hover:bg-panel-2"
                  >
                    <span className="text-text">{ins.symbol}</span>
                    <span className="text-[10px] uppercase text-muted">
                      {ins.market}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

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

          <Button size="sm" variant="ghost" onClick={() => setIndOpen(true)}>
            ƒx Indicators
          </Button>

          <select
            value={chartType}
            onChange={(e) => setChartType(e.target.value as ChartType)}
            className={`${inputCls} py-1.5 text-xs`}
            title="Chart type"
          >
            <option value="candles">Candles</option>
            <option value="hollow">Hollow</option>
            <option value="bars">Bars</option>
            <option value="line">Line</option>
            <option value="area">Area</option>
            <option value="baseline">Baseline</option>
            <option value="heikin">Heikin Ashi</option>
          </select>

          <select
            value={scaleMode}
            onChange={(e) => setScaleMode(e.target.value as ScaleMode)}
            className={`${inputCls} py-1.5 text-xs`}
            title="Price scale mode"
          >
            <option value="normal">Scale: Normal</option>
            <option value="log">Scale: Log</option>
            <option value="percent">Scale: %</option>
          </select>

          <span title="Auto-fit the price scale">
            <Button
              size="sm"
              variant={autoscale ? "gold" : "ghost"}
              onClick={() => setAutoscale((v) => !v)}
            >
              Auto
            </Button>
          </span>

          <div className="relative">
            <Button size="sm" variant="ghost" onClick={() => setGearOpen((o) => !o)}>
              Settings
            </Button>
            {gearOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setGearOpen(false)}
                />
                <div className="absolute left-0 top-full z-40 mt-1 w-52 rounded-lg border border-border bg-panel p-2 shadow-xl">
                  {(
                    [
                      ["Grid lines", showGrid, setShowGrid],
                      ["Volume", showVolume, setShowVolume],
                      ["Watermark", showWatermark, setShowWatermark],
                      ["Bar countdown", showCountdown, setShowCountdown],
                    ] as [string, boolean, (v: boolean) => void][]
                  ).map(([label, on, set]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => set(!on)}
                      className="flex w-full items-center justify-between rounded px-2 py-1.5 text-xs text-text hover:bg-panel-2"
                    >
                      {label}
                      <span
                        className={`relative h-4 w-7 rounded-full transition-colors ${
                          on ? "bg-gold" : "bg-border"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 h-3 w-3 rounded-full bg-black transition-all ${
                            on ? "left-3.5" : "left-0.5"
                          }`}
                        />
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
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
              ? "crosshairs synced · click a pane to target it"
              : "[ ] timeframe · Shift+1/2/4 · / search · a analyze · m magnet · ? help"}
          </span>
        </div>

        <div className={gridCls}>
          {slots.slice(0, layout).map((s, i) => (
            <div
              key={i}
              onClick={() => setActiveSlot(i)}
              className={`relative h-full min-h-0 overflow-hidden rounded-lg transition-shadow ${
                activeIdx === i ? "ring-1 ring-gold/60" : ""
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
                  indicators={indByPane[i] ?? NO_INDICATORS}
                  initialDrawings={drawingsByPane[i] ?? EMPTY_DRAWINGS}
                  onDrawingsChange={drawCallbacks[i]}
                  magnet={magnet}
                  onMagnetChange={setMagnet}
                  alerts={i === activeIdx ? chartAlerts : undefined}
                  onRequestAlert={i === activeIdx ? handleRequestAlert : undefined}
                  onRemoveAlert={i === activeIdx ? handleRemoveAlert : undefined}
                  chartType={chartType}
                  scaleMode={scaleMode}
                  autoscale={autoscale}
                  showWatermark={showWatermark}
                  showCountdown={showCountdown}
                  showGrid={showGrid}
                  showVolume={showVolume}
                  showLegend
                  showTools={i === activeIdx}
                />
              ) : (
                <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-panel px-4 text-center text-sm text-muted">
                  Pick an instrument from the watchlist for this pane
                </div>
              )}
            </div>
          ))}
        </div>

        {error && (
          <div className="rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
            {error}
          </div>
        )}

        <div className="max-h-[26vh] shrink-0 overflow-y-auto">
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

      {/* keyboard shortcuts help (TV-style ? overlay) */}
      {helpOpen && (
        <div
          data-palette-overlay
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setHelpOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-lg border border-border bg-panel p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-text">Keyboard shortcuts</h3>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="rounded p-1 text-muted hover:bg-panel-2 hover:text-text"
              >
                ✕
              </button>
            </div>
            <div className="grid gap-x-6 gap-y-1.5 text-[11px] sm:grid-cols-2">
              {HELP_ROWS.map(([k, d]) => (
                <div key={k} className="flex items-center justify-between gap-3">
                  <span className="text-muted">{d}</span>
                  <kbd className="rounded border border-border bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-text">
                    {k}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <IndicatorDialog
        open={indOpen}
        value={indByPane[activeIdx] ?? NO_INDICATORS}
        onChange={(v) =>
          setIndByPane((prev) => {
            const next = [...prev];
            next[activeIdx] = v;
            return next;
          })
        }
        onClose={() => setIndOpen(false)}
      />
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
