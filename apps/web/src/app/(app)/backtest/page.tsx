"use client";

import { useState } from "react";
import { runBacktest } from "@/lib/api";
import { fmtPrice, fmtPct, fmtCompact } from "@/lib/format";
import { PaperTradingEngine } from "@/api/quontra_api/paper";
import { FakeAdapter } from "./tests/conftest";

export default function BacktestPage() {
  const [market, setMarket] = useState("crypto");
  const [symbol, setSymbol] = useState("BTC");
  const [strategy, setStrategy] = useState("supertrend");
  const [timeframe, setTimeframe] = useState("1h");
  const [commission, setCommission] = useState(5);
  const [slippage, setSlippage] = useState(2);
  const [spread, setSpread] = useState(1);
  const [riskPct, setRiskPct] = useState(1);
  const [equity, setEquity] = useState(10_000);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState(null);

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
      });
      setResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Backend error");
    } finally {
      setLoading(false);
    }
  }, [market, symbol, strategy, timeframe, commission, slippage, spread, riskPct, equity]);

  if (!result && !loading) {
    return (
      <div className="rounded-lg border border-border bg-panel p-6">
        <h2 className="text-sm font-medium text-gold mb-3">Backtesting Engine</h2>
        <p className="text-sm text-muted">
          Run a cost-aware backtest with realistic commission, slippage and spread.
        </p>
        <div className="grid grid-cols-2 gap-3 mt-4">
          <label className="block text-xs uppercase tracking-wider text-muted mb-1">
            Market
          </label>
          <select
            value={market}
            onChange={(e) => setMarket(e.target.value as Market)}
            className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
          >
            <option value="crypto">crypto</option>
            <option value="india">india</option>
            <option value="forex">forex</option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3 mt-4">
          <label className="block text-xs uppercase tracking-wider text-muted mb-1">
            Symbol
          </label>
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value as Market)}
            className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
          >
            <option value="BTC">BTC/USD</option>
            <option value="ETH">ETH/USD</option>
            <option value="AAPL">AAPL</option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3 mt-4">
          <label className="block text-xs uppercase tracking-wider text-muted mb-1">
            Strategy
          </label>
          <select
            value={strategy}
            onChange={(e) => setStrategy(e.target.value)}
            className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
          >
            <option value="supertrend">Supertrend</option>
            <option value="rsi">RSI</option>
            <option value="ema">EMA</option>
            <option value="bb">Bollinger Bands</option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3 mt-4">
          <label className="block text-xs uppercase tracking-wider text-muted mb-1">
            Timeframe
          </label>
          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as Timeframe)}
            className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
          >
            <option value="1h">1h</option>
            <option value="4h">4h</option>
            <option value="1D">1D</option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3 mt-4">
          <label className="block text-xs uppercase tracking-wider text-muted mb-1">
            Starting equity
          </label>
          <input
            value={equity}
            onChange={(e) => setEquity(Number(e.target.value) || 10_000)}
            type="number"
            className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
          />
        </div>
        <div className="grid grid-cols-3 gap-2 mt-4">
          <label className="block text-xs uppercase tracking-wider text-muted mb-1">
            Commission (bps)
          </label>
          <input
            value={commission}
            onChange={(e) => setCommission(Number(e.target.value) || 5)}
            type="number"
            className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
          />
          <label className="block text-xs uppercase tracking-wider text-muted mb-1">
            Slippage (bps)
          </label>
          <input
            value={slippage}
            onChange={(e) => setSlippage(Number(e.target.value) || 2)}
            type="number"
            className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
          />
          <label className="block text-xs uppercase tracking-wider text-muted mb-1">
            Spread (bps)
          </label>
          <input
            value={spread}
            onChange={(e) => setSpread(Number(e.target.value) || 1)}
            type="number"
            className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
          />
          <label className="block text-xs uppercase tracking-wider text-muted mb-1">
            Risk % per trade
          </label>
          <input
            value={riskPct}
            onChange={(e) => setRiskPct(Number(e.target.value) || 1)}
            type="number"
            className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
          />
        </div>
        <div className="mt-6">
          <button
            onClick={run}
            disabled={loading}
            className="rounded bg-gold py-2.5 text-sm font-medium text-black transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {loading ? "Running…" : "Run backtest"}
          </button>
        </div>
      </div>
    );
  }

  if (result) {
    const wins = result.winning_trades;
    const losses = result.losing_trades;
    const winRate = result.win_rate * 100;
    const total = result.total_trades;
    const netPct = result.net_pnl_pct;
    const maxDD = result.max_drawdown_pct;
    const pf = result.profit_factor;
    const avgRR = result.avg_risk_reward;
    const costs = result.costs_paid;

    return (
      <div className="p-6">
        <div className="grid grid-cols-2 gap-4 mb-6">
          <StatCard label="Total trades" value={String(result.total_trades)} />
          <StatCard label="Win rate" value={`${winRate.toFixed(2)}%`} />
          <StatCard label="Profit factor" value={String(pf?.toFixed(2) ?? "—")} />
          <StatCard label="Max drawdown" value={`${maxDD?.toFixed(2)}%`} />
        </div>
        <div className="grid grid-cols-2 gap-4 mb-6">
          <StatCard label="Net P&L" value={`${fmtPct(netPct)}`} />
          <StatCard label="Gross costs" value={fmtCompact(costs)} />
          <StatCard label="Avg R:R" value={avgRR ? avgRR.toFixed(2) : "—"} />
          <StatCard label="Trades won" value={String(wins)} />
        </div>

        <h2 className="mt-4 text-sm font-medium text-gold">Equity curve</h2>
        <div className="h-32 rounded-lg border border-border bg-panel">
          {/* simple sparkline using canvas */}
          <canvas
            className="w-full h-full"
            width={300}
            height={32}
            style={{ background: "#0d0d0f" }}
          >
            <script>
              const ctx = this.getContext("2d");
              const equities = [result.equity_curve.map((p) => p.equity)];
              const maxE = Math.max(...equities.flat());
              const minE = Math.min(...equities.flat());
              const range = Math.max(maxE - minE, 1);
              ctx.clearRect(0, 0, 300, 32);
              ctx.beginPath();
              equities[0].forEach((v, i) => {
                const x = (i / equities[0].length) * 300;
                const y = (1 - ((v - minE) / range)) * 32;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              });
              ctx.strokeStyle = "#16c784";
              ctx.lineWidth = 2;
              ctx.stroke();
            </script>
          </canvas>
        </div>

        <div className="mt-6 text-xs text-muted">
          {" "}
          Trades: {result.total_trades} · Won: {String(result.winning_trades)} · Lost: {String(result.losing_trades)} · {" "}
          PnL {fmtPct(result.net_pnl_pct)} · Costs: {fmtCompact(result.costs_paid)} · {" "}
          R:R avg {String((result.avg_risk_reward ?? "—").padEnd(4))}
        </div>
        <button
          onClick={() => window.location.reload()}
          className="mt-3 rounded bg-gold px-3 py-1.5 text-sm text-black hover:opacity-90"
        >
          Run again
        </button>
      </div>
    );
  }

  function StatCard({ label, value }: { label: string; value: string }) {
    return (
      <div className="rounded-lg border border-border bg-panel p-3">
        <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
        <div className="mt-1 font-mono">{value}</div>
      </div>
  }
}