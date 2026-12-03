"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchStrategies, runBacktest, type StrategiesResponse } from "@/lib/api";
import { fmtCompact, fmtPct, fmtPrice } from "@/lib/format";
import { TIMEFRAMES, type BacktestResult, type Market, type Timeframe } from "@/lib/types";

const SYMBOLS: Record<Market, string[]> = {
  crypto: ["BTC", "ETH", "SOL"],
  india: ["NIFTY50", "BANKNIFTY", "SENSEX"],
  forex: ["EUR/USD", "GBP/USD", "USD/JPY"],
};

function StatCard({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-border bg-panel p-3">
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className={`mt-1 font-mono text-sm ${tone ?? ""}`}>{value}</div>
    </div>
  );
}

function EquityCurve({ points }: { points: { time: number; equity: number }[] }) {
  if (points.length < 2) {
    return (
      <div className="flex h-40 items-center justify-center rounded-lg border border-border bg-panel text-sm text-muted">
        Not enough data to plot
      </div>
    );
  }
  const values = points.map((p) => p.equity);
  const max = Math.max(...values);
  const min = Math.min(...values);
  const range = Math.max(max - min, 1e-9);
  const W = 600;
  const H = 160;
  const path = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * W;
      const y = H - ((v - min) / range) * (H - 8) - 4;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const up = values[values.length - 1] >= values[0];
  const color = up ? "#16c784" : "#ea3943";
  return (
    <div className="rounded-lg border border-border bg-panel p-3">
      <div className="mb-2 flex items-center justify-between text-[10px] uppercase tracking-wider text-muted">
        <span>Equity curve</span>
        <span className="font-mono">
          {fmtCompact(min)} → {fmtCompact(max)}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full" preserveAspectRatio="none">
        <polyline points={path.replace(/[ML]/g, " ").trim()} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

export default function BacktestPage() {
  const [market, setMarket] = useState<Market>("crypto");
  const [symbol, setSymbol] = useState("BTC");
  const [strategy, setStrategy] = useState("supertrend");
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");
  const [commission, setCommission] = useState(5);
  const [slippage, setSlippage] = useState(2);
  const [spread, setSpread] = useState(1);
  const [riskPct, setRiskPct] = useState(1);
  const [equity, setEquity] = useState(10_000);
  const [bars, setBars] = useState(2000);
  const [strategies, setStrategies] = useState<StrategiesResponse["strategies"]>([]);
  const [strategiesLoading, setStrategiesLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResult | null>(null);

  useEffect(() => {
    fetchStrategies()
      .then((r) => {
        setStrategies(r.strategies);
        setStrategiesLoading(false);
      })
      .catch((e) => {
        setStrategies([]);
        setStrategiesLoading(false);
        setError(e instanceof Error ? e.message : "Failed to load strategies");
      });
  }, []);

  useEffect(() => {
    const options = SYMBOLS[market];
    if (!options.includes(symbol)) setSymbol(options[0]);
  }, [market, symbol]);

  const strategyDef = strategies.find((s) => s.key === strategy);
  const allowedTimeframes =
    strategyDef && strategyDef.timeframes.length > 0 ? strategyDef.timeframes : TIMEFRAMES;

  useEffect(() => {
    const def = strategies.find((s) => s.key === strategy);
    if (!def || def.timeframes.length === 0) return;
    if (!def.timeframes.includes(timeframe)) setTimeframe(def.timeframes[0]);
  }, [strategies, strategy, timeframe]);

  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await runBacktest({
        market,
        symbol,
        strategy,
        timeframe,
        params: {},
        commission_bps: commission,
        slippage_bps: slippage,
        spread_bps: spread,
        risk_per_trade_pct: riskPct,
        starting_equity: equity,
        bars,
      });
      setResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Backend error");
    } finally {
      setLoading(false);
    }
  }, [market, symbol, strategy, timeframe, commission, slippage, spread, riskPct, equity, bars]);

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="rounded-lg border border-border bg-panel p-4">
        <h2 className="text-sm font-medium text-gold">Backtesting engine</h2>
        <p className="mt-1 text-xs text-muted">
          Cost-aware backtest with commission, slippage and spread. No look-ahead — fills on next
          open.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <label className="block text-[10px] uppercase tracking-wider text-muted">
            Market
            <select
              value={market}
              onChange={(e) => setMarket(e.target.value as Market)}
              className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
            >
              <option value="crypto">crypto</option>
              <option value="india">india</option>
              <option value="forex">forex</option>
            </select>
          </label>

          <label className="block text-[10px] uppercase tracking-wider text-muted">
            Symbol
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
            >
              {SYMBOLS[market].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-[10px] uppercase tracking-wider text-muted">
            Strategy
            <select
              value={strategy}
              onChange={(e) => setStrategy(e.target.value)}
              className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
            >
              {strategiesLoading && <option value={strategy}>Loading strategies…</option>}
              {!strategiesLoading && strategies.length === 0 && (
                <option value={strategy}>{strategyDef?.name ?? strategy}</option>
              )}
              {strategies.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-[10px] uppercase tracking-wider text-muted">
            Timeframe
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as Timeframe)}
              className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
            >
              {allowedTimeframes.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-[10px] uppercase tracking-wider text-muted">
            Starting equity
            <input
              type="number"
              value={equity}
              onChange={(e) => setEquity(Number(e.target.value) || 10_000)}
              className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
            />
          </label>

          <label className="block text-[10px] uppercase tracking-wider text-muted">
            Commission (bps)
            <input
              type="number"
              value={commission}
              onChange={(e) => setCommission(Number(e.target.value) || 0)}
              className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
            />
          </label>

          <label className="block text-[10px] uppercase tracking-wider text-muted">
            Slippage (bps)
            <input
              type="number"
              value={slippage}
              onChange={(e) => setSlippage(Number(e.target.value) || 0)}
              className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
            />
          </label>

          <label className="block text-[10px] uppercase tracking-wider text-muted">
            Risk % per trade
            <input
              type="number"
              value={riskPct}
              onChange={(e) => setRiskPct(Number(e.target.value) || 1)}
              className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
            />
          </label>

          <label className="block text-[10px] uppercase tracking-wider text-muted">
            Spread (bps)
            <input
              type="number"
              value={spread}
              onChange={(e) => setSpread(Number(e.target.value) || 0)}
              className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
            />
          </label>

          <label className="block text-[10px] uppercase tracking-wider text-muted">
            History (bars)
            <select
              value={bars}
              onChange={(e) => setBars(Number(e.target.value))}
              className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
            >
              <option value={1000}>1,000 — fast</option>
              <option value={2000}>2,000 — recommended</option>
              <option value={5000}>5,000 — deep (~1 min)</option>
            </select>
          </label>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <button
            onClick={run}
            disabled={loading || strategiesLoading || !symbol}
            className="rounded bg-gold px-4 py-2 text-sm font-medium text-black transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {loading
              ? bars >= 5000
                ? "Running deep backtest…"
                : "Running…"
              : "Run backtest"}
          </button>
          {!symbol && <span className="text-xs text-muted">Select a symbol to run a backtest</span>}
          {loading && bars >= 5000 && (
            <span className="text-xs text-muted">Deep history can take up to a minute</span>
          )}
        </div>

        {error && (
          <div className="mt-3 rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
            {error}
          </div>
        )}
      </div>

      {result && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="Total trades" value={String(result.total_trades)} />
            <StatCard
              label="Win rate"
              value={`${(result.win_rate * 100).toFixed(1)}%`}
              tone={result.win_rate >= 0.5 ? "text-bull" : "text-bear"}
            />
            <StatCard
              label="Net P&L"
              value={fmtPct(result.net_pnl_pct)}
              tone={result.net_pnl_pct >= 0 ? "text-bull" : "text-bear"}
            />
            <StatCard
              label="Profit factor"
              value={result.profit_factor >= 999 ? "∞" : result.profit_factor.toFixed(2)}
            />
            <StatCard
              label="Max drawdown"
              value={`-${result.max_drawdown_pct.toFixed(2)}%`}
              tone="text-bear"
            />
            <StatCard
              label="Trades won / lost"
              value={`${result.winning_trades} / ${result.losing_trades}`}
            />
            <StatCard
              label="Avg R:R"
              value={result.avg_risk_reward ? result.avg_risk_reward.toFixed(2) : "—"}
            />
            <StatCard label="Costs paid" value={fmtCompact(result.costs_paid)} />
          </div>

          <EquityCurve points={result.equity_curve} />

          <div className="rounded-lg border border-border bg-panel">
            <div className="border-b border-border px-4 py-2 text-sm font-medium text-gold">
              Trades ({result.trades.length})
            </div>
            {result.trades.length === 0 ? (
              <div className="p-4 text-center text-sm text-muted">
                No trades — strategy found no valid setups in this range.
              </div>
            ) : (
              <div className="max-h-80 overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-panel">
                    <tr className="text-[10px] uppercase tracking-wider text-muted">
                      <th className="px-4 py-2">Direction</th>
                      <th className="px-4 py-2">Entry</th>
                      <th className="px-4 py-2">Exit</th>
                      <th className="px-4 py-2">P&L</th>
                      <th className="px-4 py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {result.trades.slice(0, 100).map((t, i) => (
                      <tr key={i} className="border-t border-border/60">
                        <td className={`px-4 py-1.5 ${t.direction === "long" ? "text-bull" : "text-bear"}`}>
                          {t.direction.toUpperCase()}
                        </td>
                        <td className="px-4 py-1.5">{fmtPrice(t.entry)}</td>
                        <td className="px-4 py-1.5">{fmtPrice(t.exit)}</td>
                        <td className={`px-4 py-1.5 ${t.pnl >= 0 ? "text-bull" : "text-bear"}`}>
                          {fmtPct(t.pnl_pct * 100)}
                        </td>
                        <td className="px-4 py-1.5 font-sans text-muted">{t.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {result.trades.length > 100 && (
              <div className="border-t border-border px-4 py-2 text-xs text-muted">
                Showing 100 of {result.trades.length} trades
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
