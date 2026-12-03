"use client";

import { useCallback, useEffect, useState } from "react";
import {
  closePaperPosition,
  fetchPaperAccount,
  fetchPaperPerformance,
  placePaperOrder,
  resetPaperAccount,
} from "@/lib/api";
import { fmtPrice, fmtTime } from "@/lib/format";
import type { Market, PaperAccount } from "@/lib/types";

type Performance = {
  total_trades?: number;
  winning_trades?: number;
  losing_trades?: number;
  win_rate?: number;
  profit_factor?: number;
  net_realized?: number;
};

const SYMBOLS: Record<Market, string[]> = {
  crypto: ["BTC", "ETH", "SOL"],
  india: ["NIFTY50", "BANKNIFTY", "SENSEX"],
  forex: ["EUR/USD", "GBP/USD", "USD/JPY"],
};

export default function PaperTradingPage() {
  const [account, setAccount] = useState<PaperAccount | null>(null);
  const [performance, setPerformance] = useState<Performance>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [market, setMarket] = useState<Market>("crypto");
  const [symbol, setSymbol] = useState("BTC");
  const [qtyRaw, setQtyRaw] = useState("0.01");
  const [riskPct, setRiskPct] = useState(1);
  const [stopLoss, setStopLoss] = useState("");
  const [takeProfit, setTakeProfit] = useState("");

  const qty = qtyRaw.trim() === "" ? undefined : Number(qtyRaw);
  const quantity =
    qty !== undefined && Number.isFinite(qty) && qty > 0 ? qty : undefined;

  const refresh = useCallback(async () => {
    try {
      const [acct, perf] = await Promise.all([
        fetchPaperAccount(),
        fetchPaperPerformance(),
      ]);
      setAccount(acct);
      setPerformance(perf);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load account");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 15_000);
    return () => clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    const options = SYMBOLS[market];
    if (!options.includes(symbol)) setSymbol(options[0]);
  }, [market, symbol]);

  const submitOrder = useCallback(
    async (orderSide: "buy" | "sell") => {
      setBusy(true);
      setError(null);
      try {
        await placePaperOrder({
          market,
          symbol,
          side: orderSide,
          quantity,
          order_type: "market",
          stop_loss: stopLoss ? Number(stopLoss) : undefined,
          take_profit: takeProfit ? Number(takeProfit) : undefined,
          risk_pct: riskPct,
          idempotency_key: `paper_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        });
        await refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Order failed");
      } finally {
        setBusy(false);
      }
    },
    [market, symbol, quantity, stopLoss, takeProfit, riskPct, refresh]
  );

  const closePosition = useCallback(
    async (id: string) => {
      setBusy(true);
      setError(null);
      try {
        await closePaperPosition(id);
        await refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Close failed");
      } finally {
        setBusy(false);
      }
    },
    [refresh]
  );

  const reset = useCallback(async () => {
    if (!window.confirm("Reset your paper account? All positions and orders will be deleted."))
      return;
    setBusy(true);
    setError(null);
    try {
      await resetPaperAccount();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reset failed");
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  if (loading && !account) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-border bg-panel text-sm text-muted">
        Loading paper account…
      </div>
    );
  }

  const positions = account?.open_positions ?? [];
  const orders = account?.orders ?? [];
  const pnlTone =
    (account?.realized_pnl ?? 0) >= 0 ? "text-bull" : "text-bear";

  return (
    <div className="space-y-4 p-4 md:p-6">
      {error && (
        <div className="rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-border bg-panel p-4">
          <h2 className="text-sm font-medium text-gold">Account</h2>
          <div className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-muted">Starting balance</span>
              <span className="font-mono">{fmtPrice(account?.starting_balance)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Balance</span>
              <span className="font-mono">{fmtPrice(account?.balance)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Equity (live)</span>
              <span className="font-mono">{fmtPrice(account?.equity)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Realized P&L</span>
              <span className={`font-mono ${pnlTone}`}>
                {fmtPrice(account?.realized_pnl)}
              </span>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              onClick={refresh}
              disabled={busy}
              className="rounded border border-border px-3 py-1.5 text-xs text-text hover:border-gold disabled:opacity-50"
            >
              Refresh
            </button>
            <button
              onClick={reset}
              disabled={busy}
              className="rounded border border-bear/40 px-3 py-1.5 text-xs text-bear hover:bg-bear/10 disabled:opacity-50"
            >
              Reset account
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-panel p-4">
          <h2 className="text-sm font-medium text-gold">Performance</h2>
          <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted">Trades</div>
              <div className="font-mono">{performance.total_trades ?? 0}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted">Win rate</div>
              <div className="font-mono">
                {performance.win_rate !== undefined
                  ? `${(performance.win_rate * 100).toFixed(1)}%`
                  : "—"}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted">
                Profit factor
              </div>
              <div className="font-mono">
                {performance.profit_factor !== undefined
                  ? performance.profit_factor.toFixed(2)
                  : "—"}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted">Won</div>
              <div className="font-mono text-bull">
                {performance.winning_trades ?? 0}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted">Lost</div>
              <div className="font-mono text-bear">{performance.losing_trades ?? 0}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted">
                Net realized
              </div>
              <div className="font-mono">{fmtPrice(performance.net_realized)}</div>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border bg-panel p-4">
          <h2 className="text-sm font-medium text-gold">
            Open positions ({positions.length})
          </h2>
          {positions.length === 0 ? (
            <div className="mt-3 text-sm text-muted">No open positions</div>
          ) : (
            <div className="mt-3 space-y-2">
              {positions.map((p) => (
                <div key={p.id} className="rounded border border-border bg-panel-2 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">
                      {p.symbol}{" "}
                      <span
                        className={p.side === "long" ? "text-bull" : "text-bear"}
                      >
                        {p.side.toUpperCase()}
                      </span>
                    </span>
                    <span className="font-mono text-xs text-muted">
                      {fmtPrice(p.current_price)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted">
                    <span>qty {p.quantity}</span>
                    <span>entry {fmtPrice(p.entry_price)}</span>
                    <span>SL {fmtPrice(p.stop_loss)}</span>
                    <span>TP {fmtPrice(p.take_profit)}</span>
                    <span>opened {fmtTime(p.opened_at)}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <span
                      className={`font-mono text-sm ${
                        p.unrealized_pnl >= 0 ? "text-bull" : "text-bear"
                      }`}
                    >
                      {fmtPrice(p.unrealized_pnl)} unrealized
                    </span>
                    <button
                      onClick={() => closePosition(p.id)}
                      disabled={busy}
                      className="rounded border border-bear/40 px-2 py-1 text-xs text-bear hover:bg-bear/10 disabled:opacity-50"
                    >
                      Close
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-border bg-panel p-4">
          <h2 className="text-sm font-medium text-gold">Place paper order</h2>
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-2 gap-3">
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
                Quantity
                <input
                  type="number"
                  min="0.0001"
                  step="0.0001"
                  value={qtyRaw}
                  onChange={(e) => setQtyRaw(e.target.value)}
                  className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
                />
              </label>
              <label className="block text-[10px] uppercase tracking-wider text-muted">
                Risk % (optional sizing)
                <input
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={riskPct}
                  onChange={(e) => setRiskPct(Number(e.target.value) || 1)}
                  className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
                />
              </label>
              <label className="block text-[10px] uppercase tracking-wider text-muted">
                Stop loss
                <input
                  type="number"
                  placeholder="optional"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
                />
              </label>
              <label className="block text-[10px] uppercase tracking-wider text-muted">
                Take profit
                <input
                  type="number"
                  placeholder="optional"
                  value={takeProfit}
                  onChange={(e) => setTakeProfit(e.target.value)}
                  className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
                />
              </label>
            </div>
            {quantity === undefined && !stopLoss && (
              <p className="text-[10px] uppercase tracking-wider text-muted">
                Enter a quantity or a stop loss to place an order
              </p>
            )}
            <div className="flex gap-2">
              <button
                onClick={() => submitOrder("buy")}
                disabled={busy || (quantity === undefined && !stopLoss)}
                className="flex-1 rounded bg-bull px-3 py-2 text-sm font-medium text-black hover:opacity-90 disabled:opacity-50"
              >
                Buy / Long
              </button>
              <button
                onClick={() => submitOrder("sell")}
                disabled={busy || (quantity === undefined && !stopLoss)}
                className="flex-1 rounded bg-bear px-3 py-2 text-sm font-medium text-black hover:opacity-90 disabled:opacity-50"
              >
                Sell / Short
              </button>
            </div>
            <p className="text-[10px] uppercase tracking-wider text-muted">
              Virtual funds only — no real money is used
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-border bg-panel p-4">
        <h2 className="text-sm font-medium text-gold">
          Order history ({orders.length})
        </h2>
        {orders.length === 0 ? (
          <div className="mt-3 text-sm text-muted">No orders yet</div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-muted">
                  <th className="px-2 py-2">Time</th>
                  <th className="px-2 py-2">Symbol</th>
                  <th className="px-2 py-2">Side</th>
                  <th className="px-2 py-2">Qty</th>
                  <th className="px-2 py-2">Price</th>
                  <th className="px-2 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {orders.slice(0, 50).map((o) => (
                  <tr key={o.id} className="border-t border-border/60">
                    <td className="px-2 py-1.5">{fmtTime(o.created_at)}</td>
                    <td className="px-2 py-1.5">{o.symbol}</td>
                    <td
                      className={`px-2 py-1.5 ${
                        o.side === "buy" ? "text-bull" : "text-bear"
                      }`}
                    >
                      {o.side.toUpperCase()}
                    </td>
                    <td className="px-2 py-1.5">{o.quantity}</td>
                    <td className="px-2 py-1.5">{fmtPrice(o.price)}</td>
                    <td className="px-2 py-1.5 text-muted">{o.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
