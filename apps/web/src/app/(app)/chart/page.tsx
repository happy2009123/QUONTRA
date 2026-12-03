"use client";

import { useCallback, useEffect, useState } from "react";
import PriceChart, { type ChartStatus } from "@/components/PriceChart";
import StrategyPanel from "@/components/StrategyPanel";
import SignalCard from "@/components/SignalCard";
import Watchlist from "@/components/Watchlist";
import {
  runAnalysis,
  startMonitor,
  stopMonitor,
  fetchMonitors,
  type AnalyzeResponse,
} from "@/lib/api";
import type { Market, Timeframe } from "@/lib/types";

export default function ChartPage() {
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
    if (monitorKey) stopMonitor(monitorKey).catch(() => undefined);
    setMonitorKey(null);
  }, [monitorKey]);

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
    } catch (e) {
      setAnalysis(null);
      setError(e instanceof Error ? e.message : "Analysis failed");
    } finally {
      setAnalyzing(false);
    }
  }, [market, symbol, strategyKey, timeframe, params]);

  const toggleMonitor = useCallback(async () => {
    if (monitorKey) {
      try {
        await stopMonitor(monitorKey);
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
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start monitor");
    }
  }, [monitorKey, market, symbol, strategyKey, timeframe, params]);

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
            />
            {chartStatus && (
              <div className="rounded-lg border border-border bg-panel px-4 py-3 text-[11px] text-muted">
                <div className="flex justify-between">
                  <span>Source</span>
                  <span className="text-text">{chartStatus.source ?? "—"}</span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span>Candles</span>
                  <span className="text-text">{chartStatus.candleCount}</span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span>WebSocket</span>
                  <span className={chartStatus.wsConnected ? "text-bull" : "text-bear"}>
                    {chartStatus.wsConnected ? "connected" : "disconnected (auto-reconnect)"}
                  </span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span>Data freshness</span>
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
