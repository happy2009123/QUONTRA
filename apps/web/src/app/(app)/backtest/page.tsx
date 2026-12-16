"use client";

import { useCallback, useEffect, useState } from "react";
import { FlaskConical, Play, TrendingUp } from "lucide-react";
import { useToast } from "@/components/Toast";
import { Button, Card, EmptyState, Field, PageHeader, inputCls } from "@/components/ui";
import {
  fetchInstruments,
  fetchStrategies,
  runBacktest,
  runPortfolioBacktest,
  type PortfolioBacktestResult,
  type StrategiesResponse,
} from "@/lib/api";
import { fmtCompact, fmtPct, fmtPrice } from "@/lib/format";
import { TIMEFRAMES, type BacktestResult, type Market, type Timeframe } from "@/lib/types";

const SYMBOLS: Record<Market, string[]> = {
  crypto: ["BTC", "ETH", "SOL"],
  india: ["NIFTY50", "BANKNIFTY", "SENSEX"],
  forex: ["EUR/USD", "GBP/USD", "USD/JPY"],
  indices: ["SP500", "DJIA", "NIKKEI"],
};

function StatCard({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-border bg-panel px-4 py-3">
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</div>
      <div className={`mt-1 font-mono text-lg font-medium ${tone ?? ""}`}>{value}</div>
    </div>
  );
}

function EquityCurve({ points }: { points: { time: number; equity: number }[] }) {
  if (points.length < 2) {
    return (
      <Card>
        <EmptyState
          icon={<TrendingUp className="h-4 w-4" />}
          title="Not enough data to plot"
          description="Run a backtest with more history to see the equity curve."
        />
      </Card>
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
    <Card
      title="Equity curve"
      actions={
        <span className="font-mono text-[11px] text-muted">
          {fmtCompact(min)} → {fmtCompact(max)}
        </span>
      }
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-40 w-full"
        preserveAspectRatio="none"
        role="img"
        aria-label="Equity curve"
      >
        <defs>
          <linearGradient id="eq-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.25" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${path} L${W},${H} L0,${H} Z`} fill="url(#eq-fill)" stroke="none" />
        <polyline
          points={path.replace(/[ML]/g, " ").trim()}
          fill="none"
          stroke={color}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </Card>
  );
}

export default function BacktestPage() {
  const toast = useToast();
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
  const [targetR, setTargetR] = useState(""); // "" = structure target (auto)
  const [emaFilter, setEmaFilter] = useState(""); // "" = regime filter off
  const [strategies, setStrategies] = useState<StrategiesResponse["strategies"]>([]);
  const [strategiesLoading, setStrategiesLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [portfolio, setPortfolio] = useState<PortfolioBacktestResult | null>(null);
  // dynamic instrument list per market — static SYMBOLS is the fallback
  const [marketSymbols, setMarketSymbols] = useState<Record<string, string[]>>({});

  useEffect(() => {
    let cancelled = false;
    fetchInstruments(market)
      .then((r) => {
        if (cancelled) return;
        const syms = r.instruments.map((i) => i.symbol);
        if (syms.length > 0) setMarketSymbols((prev) => ({ ...prev, [market]: syms }));
      })
      .catch(() => {
        /* keep static fallback */
      });
    return () => {
      cancelled = true;
    };
  }, [market]);

  const symbols = marketSymbols[market] ?? SYMBOLS[market];

  useEffect(() => {
    let cancelled = false;
    fetchStrategies(market, symbol)
      .then((r) => {
        if (cancelled) return;
        const mr = r.market_recommended ?? [];
        setStrategies(r.strategies);
        setStrategiesLoading(false);
        // default to the market's top validated strategy on load / market
        // change — functional updater never clobbers a concurrent manual pick
        setStrategy((cur) => (mr.length > 0 && !mr.includes(cur) ? mr[0] : cur));
      })
      .catch((e) => {
        if (cancelled) return;
        setStrategies([]);
        setStrategiesLoading(false);
        setError(e instanceof Error ? e.message : "Failed to load strategies");
      });
    return () => {
      cancelled = true;
    };
  }, [market, symbol]);

  useEffect(() => {
    if (!symbols.includes(symbol)) setSymbol(symbols[0]);
  }, [symbols, symbol]);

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
        fixed_target_r: targetR ? Number(targetR) : undefined,
        regime_ema: emaFilter ? Number(emaFilter) : undefined,
      });
      setResult(res);
      toast.success(`Backtest complete — ${res.total_trades} trades`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Backend error";
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [market, symbol, strategy, timeframe, commission, slippage, spread, riskPct, equity, bars, targetR, emaFilter, toast]);

  const runPortfolio = useCallback(async () => {
    const second = symbols.find((s) => s !== symbol);
    if (!second) {
      toast.error("Need at least two instruments in this market.");
      return;
    }
    setLoading(true);
    setError(null);
    setPortfolio(null);
    try {
      const res = await runPortfolioBacktest({
        legs: [
          { market, symbol },
          { market, symbol: second },
        ],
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
      setPortfolio(res);
      toast.success(
        `Portfolio: ${res.legs.length} legs · net ${res.net_pnl_pct.toFixed(2)}%`
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Backend error";
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [symbols, symbol, market, strategy, timeframe, commission, slippage, spread, riskPct, equity, bars, toast]);

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        eyebrow="Research"
        title="Backtesting"
        description="Cost-aware backtests with commission, slippage and spread. No look-ahead — fills on next open."
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              onClick={() => void runPortfolio()}
              disabled={loading || strategiesLoading || !symbol}
            >
              <FlaskConical className="h-4 w-4" />
              Run portfolio
            </Button>
            <Button
              variant="gold"
              onClick={run}
              disabled={loading || strategiesLoading || !symbol}
            >
              <Play className="h-4 w-4" />
              {loading
                ? bars >= 5000
                  ? "Running deep backtest…"
                  : "Running…"
                : "Run backtest"}
            </Button>
          </div>
        }
      />

      <Card title="Configuration" description="Strategy, market and execution costs">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-5">
          <Field label="Market">
            <select
              value={market}
              onChange={(e) => setMarket(e.target.value as Market)}
              className={inputCls}
            >
              <option value="crypto">crypto</option>
              <option value="india">india</option>
              <option value="forex">forex</option>
              <option value="indices">indices</option>
            </select>
          </Field>

          <Field label="Symbol">
            <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className={inputCls}>
              {symbols.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Strategy">
            <select
              value={strategy}
              onChange={(e) => setStrategy(e.target.value)}
              className={inputCls}
            >
              {strategiesLoading && <option value={strategy}>Loading strategies…</option>}
              {!strategiesLoading && strategies.length === 0 && (
                <option value={strategy}>{strategyDef?.name ?? strategy}</option>
              )}
              {[...strategies]
                .sort((a, b) => {
                  const ra = a.market_recommended ? 0 : a.recommended ? 1 : 2;
                  const rb = b.market_recommended ? 0 : b.recommended ? 1 : 2;
                  return ra - rb || a.name.localeCompare(b.name);
                })
                .map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.market_recommended ? "★★ " : s.recommended ? "★ " : ""}
                    {s.name}
                  </option>
                ))}
            </select>
          </Field>

          <Field label="Timeframe">
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as Timeframe)}
              className={inputCls}
            >
              {allowedTimeframes.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Starting equity">
            <input
              type="number"
              value={equity}
              onChange={(e) => setEquity(Number(e.target.value) || 10_000)}
              className={inputCls}
            />
          </Field>

          <Field label="Commission (bps)">
            <input
              type="number"
              value={commission}
              onChange={(e) => setCommission(Number(e.target.value) || 0)}
              className={inputCls}
            />
          </Field>

          <Field label="Slippage (bps)">
            <input
              type="number"
              value={slippage}
              onChange={(e) => setSlippage(Number(e.target.value) || 0)}
              className={inputCls}
            />
          </Field>

          <Field label="Risk % per trade">
            <input
              type="number"
              value={riskPct}
              onChange={(e) => setRiskPct(Number(e.target.value) || 1)}
              className={inputCls}
            />
          </Field>

          <Field label="Spread (bps)">
            <input
              type="number"
              value={spread}
              onChange={(e) => setSpread(Number(e.target.value) || 0)}
              className={inputCls}
            />
          </Field>

          <Field label="History (bars)">
            <select
              value={bars}
              onChange={(e) => setBars(Number(e.target.value))}
              className={inputCls}
            >
              <option value={1000}>1,000 — fast</option>
              <option value={2000}>2,000 — recommended</option>
              <option value={5000}>5,000 — deep (~1 min)</option>
            </select>
          </Field>

          <Field label="Target (R)">
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setTargetR("")}
                title="Structure target — highest profit (mean WR 53.1%, net +33.7k)"
                className={`rounded px-2 py-1.5 text-[11px] ${
                  targetR === "" ? "bg-bull text-black" : "text-muted hover:bg-panel-2 hover:text-text"
                }`}
              >
                Auto
              </button>
              <button
                type="button"
                onClick={() => setTargetR("1.0")}
                title="Fixed 1.0R target — highest win rate in A/B (mean WR 59.5%)"
                className={`rounded px-2 py-1.5 text-[11px] ${
                  targetR === "1.0" ? "bg-gold text-black" : "text-muted hover:bg-panel-2 hover:text-text"
                }`}
              >
                High WR
              </button>
              <input
                type="number"
                step="0.5"
                min="0.1"
                placeholder="R"
                title="Custom fixed R-multiple target"
                value={targetR}
                onChange={(e) => setTargetR(e.target.value)}
                className={`${inputCls} w-20`}
              />
            </div>
          </Field>

          <Field label="EMA filter">
            <input
              type="number"
              step="10"
              min="2"
              placeholder="Off"
              title="Only trade with the EMA trend (e.g. 100). Empty = off"
              value={emaFilter}
              onChange={(e) => setEmaFilter(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border/70 pt-4">
          <Button variant="gold" onClick={run} disabled={loading || strategiesLoading || !symbol}>
            <FlaskConical className="h-4 w-4" />
            {loading
              ? bars >= 5000
                ? "Running deep backtest…"
                : "Running…"
              : "Run backtest"}
          </Button>
          {!symbol && <span className="text-xs text-muted">Select a symbol to run a backtest</span>}
          {loading && bars >= 5000 && (
            <span className="text-xs text-muted">Deep history can take up to a minute</span>
          )}
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
            {error}
          </div>
        )}
      </Card>

      {!result && !loading && (
        <Card>
          <EmptyState
            icon={<FlaskConical className="h-4 w-4" />}
            title="No results yet"
            description="Configure a strategy and press Run backtest to see performance, equity curve and trade log."
          />
        </Card>
      )}

      {loading && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="skeleton h-16 rounded-xl" />
          ))}
        </div>
      )}

      {result && (
        <div className="space-y-4 animate-fade-in">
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
            <StatCard label="Sharpe" value={result.sharpe ? result.sharpe.toFixed(2) : "—"} />
            <StatCard label="Sortino" value={result.sortino ? result.sortino.toFixed(2) : "—"} />
            <StatCard label="Calmar" value={result.calmar ? result.calmar.toFixed(2) : "—"} />
            <StatCard label="CAGR" value={result.cagr_pct ? `${result.cagr_pct.toFixed(2)}%` : "—"} />
            <StatCard
              label="Expectancy"
              value={result.expectancy ? result.expectancy.toFixed(2) : "—"}
            />
            <StatCard
              label="Exposure"
              value={result.exposure_pct ? `${result.exposure_pct.toFixed(2)}%` : "—"}
            />
          </div>

          <EquityCurve points={result.equity_curve} />

          <Card title={`Trades (${result.trades.length})`}>
            {result.trades.length === 0 ? (
              <EmptyState
                title="No trades"
                description="Strategy found no valid setups in this range."
              />
            ) : (
              <div className="max-h-80 overflow-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-panel">
                    <tr className="text-[10px] font-medium uppercase tracking-wider text-muted">
                      <th className="px-4 py-2">Direction</th>
                      <th className="px-4 py-2">Entry</th>
                      <th className="px-4 py-2">Exit</th>
                      <th className="px-4 py-2">P&L</th>
                      <th className="px-4 py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {result.trades.slice(0, 100).map((t, i) => (
                      <tr
                        key={i}
                        className="border-t border-border/60 transition-colors hover:bg-panel-2/50"
                      >
                        <td
                          className={`px-4 py-1.5 ${t.direction === "long" ? "text-bull" : "text-bear"}`}
                        >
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
          </Card>
        </div>
      )}

      {portfolio && (
        <div className="space-y-4 animate-fade-in">
          <Card
            title={`Portfolio result · ${portfolio.legs.map((l) => l.symbol).join(" + ")}`}
            actions={
              <button
                onClick={() => setPortfolio(null)}
                className="text-[11px] text-muted hover:text-text"
              >
                Clear
              </button>
            }
          >
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard
                label="Net P&L"
                value={fmtPct(portfolio.net_pnl_pct)}
                tone={portfolio.net_pnl_pct >= 0 ? "text-bull" : "text-bear"}
              />
              <StatCard label="Sharpe" value={portfolio.sharpe.toFixed(2)} />
              <StatCard
                label="Max drawdown"
                value={`-${portfolio.max_drawdown_pct.toFixed(2)}%`}
                tone="text-bear"
              />
              <StatCard
                label="Win rate"
                value={`${(portfolio.win_rate * 100).toFixed(1)}%`}
              />
              <StatCard label="Trades" value={String(portfolio.total_trades)} />
              <StatCard label="Sortino" value={portfolio.sortino.toFixed(2)} />
              <StatCard label="CAGR" value={`${portfolio.cagr_pct.toFixed(2)}%`} />
              <StatCard
                label="Costs paid"
                value={fmtCompact(portfolio.costs_paid)}
              />
            </div>
          </Card>

          <Card title="Per-symbol contribution">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-[10px] font-medium uppercase tracking-wider text-muted">
                    <th className="px-4 py-2">Symbol</th>
                    <th className="px-4 py-2">Trades</th>
                    <th className="px-4 py-2">Win rate</th>
                    <th className="px-4 py-2">Net P&L</th>
                    <th className="px-4 py-2">Sharpe</th>
                    <th className="px-4 py-2">Max DD</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {portfolio.legs.map((l) => (
                    <tr key={l.symbol} className="border-t border-border/60">
                      <td className="px-4 py-1.5">
                        {l.symbol}
                        <span className="ml-1.5 text-[10px] text-muted">{l.market}</span>
                      </td>
                      <td className="px-4 py-1.5">{l.total_trades}</td>
                      <td className="px-4 py-1.5">{(l.win_rate * 100).toFixed(1)}%</td>
                      <td className={`px-4 py-1.5 ${l.net_pnl_pct >= 0 ? "text-bull" : "text-bear"}`}>
                        {fmtPct(l.net_pnl_pct)}
                      </td>
                      <td className="px-4 py-1.5">{l.sharpe.toFixed(2)}</td>
                      <td className="px-4 py-1.5 text-bear">
                        -{l.max_drawdown_pct.toFixed(2)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
