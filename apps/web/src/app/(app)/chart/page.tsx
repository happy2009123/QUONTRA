"use client";

import { useCallback, useEffect, useState } from "react";
import PriceChart, { type ChartStatus } from "@/components/PriceChart";
import StrategyPanel from "@/components/StrategyPanel";
import SignalCard from "@/components/SignalCard";
import Watchlist from "@/components/Watchlist";
import { useToast } from "@/components/Toast";
import { StatusDot } from "@/components/ui";
import {
  runAnalysis,
  startMonitor,
  stopMonitor,
  fetchMonitors,
  type AnalyzeResponse,
} from "@/lib/api";
import type { Market, Timeframe } from "@/lib/types";

export default function ChartPage() {
  const toast = useToast();
  const [market, setMarket] = useState<Market>("crypto");
  const [symbol, setSymbol] = useState("BTC");
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");
  const [strategyKey, setStrategyKey] = useState("supertrend");
  const [params, setParams] = useState<Record<string, unknown>>({});
  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [monitorKey, setMonitorKey] = useState<string | null>(null);
  const [chartStatus, setChartStatus] = useState<ChartStatus | null>(null);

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
    setMarket(m);
    setSymbol("");
    setAnalysis(null);
    setError(null);
    setParams({});
  };

  const onSelectSymbol = (s: string) => {
    stopCurrentMonitor();
    setSymbol(s);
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

  const onSelectTimeframe = (tf: Timeframe) => {
    if (tf !== timeframe) {
      stopCurrentMonitor();
      setAnalysis(null);
      setError(null);
    }
    setTimeframe(tf);
  };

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
        <div className="h-[46vh] min-h-[320px] shrink-0 lg:h-[52vh]">
          {symbol ? (
            <PriceChart
              market={market}
              symbol={symbol}
              timeframe={timeframe}
              onTimeframeChange={onSelectTimeframe}
              analysis={analysis}
              onStatusChange={setChartStatus}
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-panel text-sm text-muted">
              Select an instrument from the watchlist to load its chart
            </div>
          )}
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
