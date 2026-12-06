"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSession } from "@/app/auth/actions";
import { ChartPanel } from "@/components/dashboard/ChartPanel";
import { AIAnalysisPanel } from "@/components/dashboard/AIAnalysisPanel";
import { StrategySelectionCard, type RiskLevel } from "@/components/dashboard/StrategySelectionCard";
import { PortfolioCard, SignalsCard, type CurvePoint } from "@/components/dashboard/SignalsPortfolio";
import {
  InsightsCard,
  PortfolioValueCard,
  ProCard,
  ProTraderPill,
  QuickActionsCard,
  ScannerCard,
  SignalsCard,
  TodaysPnlCard,
  WatchlistCard,
  ActivityFeedCard,
  AchievementsCard,
} from "@/components/dashboard/cards";
import { useMarketSnapshot } from "@/components/dashboard/useSnapshot";
import { useToast } from "@/components/Toast";
import {
  fetchPaperAccount,
  fetchPaperPerformance,
  fetchSignals,
  fetchStrategies,
  runAnalysis,
  type AnalyzeResponse,
  type StrategiesResponse,
} from "@/lib/api";
import type { Market, PaperAccount, Signal, Timeframe } from "@/lib/types";

const MARKET: Market = "crypto";

/** risk level → strategy pool (validated defensive / balanced / aggressive sets) */
const RISK_POOLS: Record<RiskLevel, string[]> = {
  low: ["sr", "sma", "bb", "ema", "trend", "supertrend", "meanrev"],
  medium: ["swing", "breaker", "sd", "swing2", "brk", "displacement", "intraday"],
  high: ["scalp", "crt", "ob", "premdisc", "momentum", "sweep", "mstruct"],
};

type Perf = {
  net_realized: number;
  closed_positions: { closed_at: string; realized_pnl: number }[];
};

function localDateStr(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export default function DashboardPage() {
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const [symbol, setSymbol] = useState("BTC");
  const [timeframe, setTimeframe] = useState<Timeframe>("15m");
  const [risk, setRisk] = useState<RiskLevel>("medium");
  const [strategyKey, setStrategyKey] = useState("");
  const [strategies, setStrategies] = useState<StrategiesResponse | null>(null);
  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [paper, setPaper] = useState<PaperAccount | null>(null);
  const [perf, setPerf] = useState<Perf | null>(null);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [signalsLoaded, setSignalsLoaded] = useState(false);
  /** clocks captured in fetch callbacks (event context) — keeps render pure */
  const [signalsNow, setSignalsNow] = useState(0);
  const [nowMs, setNowMs] = useState(0);
  const [today, setToday] = useState("");
  const [userName, setUserName] = useState("Trader");
  const [streak, setStreak] = useState(1);

  // streak is computed from localStorage (sync) — commit it async so the
  // effect body never calls setState synchronously
  const setStreakDeferred = useCallback((n: number) => {
    queueMicrotask(() => setStreak(n));
  }, []);

  const snap = useMarketSnapshot(MARKET, { limit: 12 });

  /* ------------------------------------------------------------ user + streak */
  useEffect(() => {
    getSession()
      .then((u) => {
        if (!u) return;
        const n =
          (u.user_metadata?.display_name as string | undefined) ??
          u.email?.split("@")[0] ??
          "Trader";
        setUserName(n);
      })
      .catch(() => undefined);

    try {
      const KEY = "quontra_visit_days";
      const today = localDateStr();
      let days: string[] = [];
      try {
        days = JSON.parse(localStorage.getItem(KEY) ?? "[]");
      } catch {
        days = [];
      }
      if (!Array.isArray(days)) days = [];
      if (days[days.length - 1] !== today) {
        days.push(today);
        if (days.length > 90) days = days.slice(-90);
        localStorage.setItem(KEY, JSON.stringify(days));
      }
      let s = 0;
      const cursor = new Date();
      for (;;) {
        if (days.includes(localDateStr(cursor))) {
          s += 1;
          cursor.setDate(cursor.getDate() - 1);
        } else {
          break;
        }
        if (s > 365) break;
      }
      setStreakDeferred(Math.max(1, s));
    } catch {
      setStreakDeferred(1);
    }
  }, [setStreakDeferred]);

  /* --------------------------------------------------------- account + signals */
  useEffect(() => {
    fetchPaperAccount()
      .then((p) => {
        setPaper(p);
        setNowMs(Date.now());
        setToday(localDateStr());
      })
      .catch(() => setPaper(null));
    fetchPaperPerformance()
      .then(setPerf)
      .catch(() => setPerf(null));
    fetchSignals(8)
      .then((r) => {
        setSignals(r.signals);
        setSignalsNow(Date.now());
      })
      .catch(() => setSignals([]))
      .finally(() => setSignalsLoaded(true));
  }, []);

  /* -------------------------------------------------------------- strategies */
  useEffect(() => {
    let cancelled = false;
    fetchStrategies(MARKET, symbol)
      .then((r) => {
        if (!cancelled) setStrategies(r);
      })
      .catch(() => {
        if (!cancelled) setStrategies(null);
      });
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  const quick = useMemo(() => {
    if (!strategies) return [];
    const all = strategies.strategies;
    const poolKeys = RISK_POOLS[risk];
    const rec = strategies.market_recommended ?? [];
    const inPoolRec = rec.filter((k) => poolKeys.includes(k));
    const poolRest = all
      .map((s) => s.key)
      .filter((k) => poolKeys.includes(k) && !inPoolRec.includes(k));
    let ordered = [...inPoolRec, ...poolRest];
    if (ordered.length === 0) ordered = [...rec, ...all.map((s) => s.key)];
    const seen = new Set<string>();
    return ordered
      .filter((k) => {
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .map((k) => all.find((s) => s.key === k))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .slice(0, 3);
  }, [strategies, risk]);

  // keep the selection inside the active quick set (market/risk aware).
  // Render-phase adjustment (React's derived-state pattern) — no effect needed.
  if (quick.length > 0 && (!strategyKey || !quick.some((q) => q.key === strategyKey))) {
    setStrategyKey(quick[0].key);
  }

  /* ------------------------------------------------------- analysis execution */
  const runIdRef = useRef(0);
  const execute = useCallback(async () => {
    if (!strategyKey || !symbol) return;
    const runId = ++runIdRef.current;
    setAnalyzing(true);
    try {
      const r = await runAnalysis({
        market: MARKET,
        symbol,
        strategy: strategyKey,
        timeframe,
        htf_timeframes: ["4h", "1D"],
        include_mtf: true,
      });
      if (runId !== runIdRef.current) return; // a newer run superseded this one
      setAnalysis(r);
    } catch (e) {
      if (runId !== runIdRef.current) return;
      setAnalysis(null);
      toastRef.current.error(
        e instanceof Error ? e.message : "Analysis failed"
      );
    } finally {
      if (runId === runIdRef.current) setAnalyzing(false);
    }
  }, [symbol, strategyKey, timeframe]);

  // debounced auto-run whenever the selection changes (initial run included)
  useEffect(() => {
    if (!strategyKey || !symbol) return;
    let cancelled = false;
    const t = window.setTimeout(() => {
      if (cancelled) return;
      void execute();
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, strategyKey, timeframe]);

  /* ----------------------------------------------------------------- derived */
  const firstName = userName.split(/[\s@]/)[0] || "Trader";

  const curve = useMemo<CurvePoint[]>(() => {
    if (!paper || !nowMs) return [];
    let cum = paper.starting_balance;
    const pts: CurvePoint[] = (perf?.closed_positions ?? [])
      .map((p) => {
        cum += p.realized_pnl;
        return { t: Date.parse(p.closed_at) || 0, e: cum };
      })
      .filter((p) => p.t > 0);
    pts.push({ t: nowMs, e: paper.equity });
    return pts;
  }, [paper, perf, nowMs]);

  const todayPnl = useMemo(() => {
    if (!perf) return 0;
    return perf.closed_positions
      .filter((p) => p.closed_at?.startsWith(today))
      .reduce((a, p) => a + p.realized_pnl, 0);
  }, [perf, today]);
  const todayPoints = useMemo(() => {
    let cum = 0;
    return (perf?.closed_positions ?? [])
      .filter((p) => p.closed_at?.startsWith(today))
      .map((p) => (cum += p.realized_pnl));
  }, [perf, today]);

  const chartInstruments = useMemo(
    () =>
      snap.instruments.length > 0
        ? snap.instruments
        : snap.rows.map((r) => ({
            symbol: r.symbol,
            display: r.display,
            market: MARKET,
          })),
    [snap.instruments, snap.rows]
  );

  return (
    <div className="space-y-4 p-4 md:p-5">
      {/* welcome row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-text">
            Welcome back, {firstName}!
          </h1>
          <p className="mt-1 text-sm text-muted">Trade smarter. With QUONTRA.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <StreakPill days={streak} />
            <ProTraderPill />
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          <PortfolioValueCard
            equity={paper?.equity ?? null}
            starting={paper?.starting_balance ?? null}
            curve={curve}
            loading={!paper}
          />
          <TodaysPnlCard
            pnl={todayPnl}
            balance={paper?.balance ?? null}
            todayPoints={todayPoints}
            loading={!paper}
          />
        </div>
      </div>

      {/* chart + AI analysis */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_370px]">
        <div className="h-[500px] lg:h-[560px]">
          <ChartPanel
            market={MARKET}
            symbol={symbol}
            instruments={chartInstruments}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            onSymbolChange={setSymbol}
            analysis={analysis}
          />
        </div>
        <div className="h-[500px] lg:h-[560px]">
          <AIAnalysisPanel
            strategies={quick.map((q) => ({ key: q.key, name: q.name }))}
            activeKey={strategyKey}
            onTabChange={setStrategyKey}
            analysis={analysis}
            analyzing={analyzing}
          />
        </div>
      </div>

      {/* watchlist · strategy · signals · portfolio */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <WatchlistCard
          rows={snap.rows.slice(0, 6)}
          selected={symbol}
          onSelect={setSymbol}
          loading={snap.loading}
        />
        <StrategySelectionCard
          strategies={quick.map((q) => ({
            key: q.key,
            name: q.name,
            category: q.category,
          }))}
          activeKey={strategyKey}
          onSelect={setStrategyKey}
          timeframe={timeframe}
          onTimeframeChange={setTimeframe}
          risk={risk}
          onRiskChange={setRisk}
          onRun={() => void execute()}
          analyzing={analyzing}
        />
        <SignalsCard signals={signals} loading={!signalsLoaded} nowMs={signalsNow} />
        <PortfolioCard
          equity={paper?.equity ?? null}
          balance={paper?.balance ?? null}
          starting={paper?.starting_balance ?? null}
          curve={curve}
          loading={!paper}
        />
      </div>

      {/* scanner · insights · actions · pro */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <ActivityFeedCard />
        <InsightsCard rows={snap.rows} refreshedAt={snap.refreshedAt} />
        <QuickActionsCard />
        <AchievementsCard />
      </div>
    </div>
  );
}
