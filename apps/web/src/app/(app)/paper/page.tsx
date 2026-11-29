"use client";

import { useState, useEffect } from "react";
import { fetchPaperAccount, placePaperOrder, closePaperPosition, fetchPaperPerformance, resetPaperAccount } from "@/lib/api";
import { fmtPrice, fmtPct } from "@/lib/format";
import PaperTradingEngine from "@/api/quontra_api/paper";

export default function PaperTradingPage() {
  const [account, setAccount] = useState(null);
  const [positions, setPositions] = useState([]);
  const [orders, setOrders] = useState([]);
  const [performance, setPerformance] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [engine] = useState(() => new PaperTradingEngine(require("@/lib/api").fetchHealth?():{}), []); // lazy init

  useEffect(() => {
    engine.refreshAccount(); // can't actually, just refetch
    fetchPaperAccount().then((a) => setAccount(a));
    fetchPaperPerformance().then((p) => setPerformance(p));
    fetchOrders().catch(() => undefined);
    const i = setInterval(() => {
      fetchPaperAccount().then(setAccount);
      fetchPaperPerformance().then(setPerformance);
    }, 15_000);
    return () => clearInterval(i);
  }, []);

  const fetchOrders = useCallback(async () => {
    const acct = account;
    if (!acct?.user_id) return;
    try {
      const orders = await engine.positions.map((p) => ({
        id: p.id,
        user_id: acct.user_id,
        market: p.market,
        symbol: p.symbol,
        side: p.side,
        quantity: Number(p.quantity),
        price: Number(p.entry_price),
        status: p.closed_at ? "closed" : "open",
        created_at: p.opened_at || "",
      }));
      setOrders(orders);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load orders");
    }
  }, [account]);

  const buy = useCallback(async () => {
    try {
      const res = await placePaperOrder({
        market,
        symbol,
        side: "buy",
        quantity: Number(buyQty.current?.value) || 1,
        order_type: "market",
        risk_pct: Number(riskPct.current?.value) || 1,
        idempotency_key: `paper_${Date.now()}`,
      });
      if (res.ok) {
        const newAcct = await fetchPaperAccount();
        setAccount(newAcct);
        await fetchOrders();
        setError(null);
      } else setError(res.error ?? "Order failed");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Submission error");
    }
  }, []);

  const close = useCallback(async (id: string) => {
    try {
      const res = await closePaperPosition(id);
      if (res.ok) {
        const newAcct = await fetchPaperAccount();
        setAccount(newAcct);
        await fetchOrders();
        setError(null);
      } else setError(res.error ?? "Close failed");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Close error");
    }
  }, []);

  const reset = async () => {
    try {
      await resetPaperAccount();
      const newAcct = await fetchPaperAccount();
      setAccount(newAcct);
      setPositions([]);
      setOrders([]);
      setPerformance({});
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reset failed");
    }
  };

  const onChange = (e) => {
    const val = Number(e.target.value);
    if (buyQty) buyQty.current.value = String(isNaN(val) ? "" : val);
    if (riskPct) riskPct.current.value = String(isNaN(val) ? "" : val);
  };

  if (!account) {
    return <div className="h-64 flex items-center justify-center rounded-lg border border-border bg-panel text-center text-sm text-muted">
      Load paper account…
    </div>;
  }

  return (
    <div className="p-4 space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <h2 className="text-sm font-medium text-gold mb-2">Account balance</h2>
          <div className="rounded-lg border border-border bg-panel p-3">
            <div className="text-[10px] uppercase tracking-wider text-muted">Starting balance</div>
            <div className="mt-1 font-mono">{fmtPrice(account.starting_balance)}</div>
            <div className="mt-1 text-muted">Equity: {fmtPrice(account.balance)}</div>
            <div className="mt-1 text-muted">Realized P&L: {fmtPrice(account.realized_pnl ?? 0)}</div>
          </div>
        </div>

        <div>
          <h2 className="text-sm font-medium text-gold mb-2">Performance</h2>
          <div className="rounded-lg border border-border bg-panel p-3">
            {performance.total_trades !== undefined && (
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div><span className="text-muted">total</span> {String(performance.total_trades)}</div>
                <div><span className="text-muted">won</span> {String(performance.winning_trades)}</div>
                <div><span className="text-muted">lost</span> {String(performance.losing_trades)}</div>
              </div>
            )}
            {performance.profit_factor !== undefined && (
              <div className="mt-2"><span className="text-muted">profit factor</span> {String(profit_factor?.toFixed(2) ?? "—")}</div>
            )}
            {performance.net_realized !== undefined && (
              <div className="mt-2"><span className="text-muted">net realized</span> {fmtPrice(performance.net_realized)}</div>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <h2 className="text-sm font-medium text-gold mb-2">Open positions</h2>
          {positions.length === 0 && (
            <div className="p-4 text-center text-sm text-muted">No open positions</div>
          )}
          {positions.map((p) => (
            <div
              key={p.id}
              className="rounded border border-border bg-panel p-3 mb-2"
            >
              <div className="flex justify-between items-start">
                <span className="font-medium">{p.symbol} {p.side}</span>
                <span className="text-xs text-muted">{fmtPrice(p.current_price)}</span>
              </div>
              <div className="mt-1 flex justify-between">
                <span className="text-bull">{fmtPrice(p.stop_loss)} SL</span>
                <span className="text-bull">{fmtPrice(p.take_profit)} TP</span>
              </div>
              <div className="mt-1 text-sm">
                {fmtPrice(p.unrealized_pnl)} {p.side === "long" ? "(unrealized gain)" : "(unrealized loss)"}
              </div>
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => close(p.id)}
                  className="rounded border border-bear/50 px-2 py-1 text-xs text-bear hover:bg-bear/10"
                >
                  close
                </button>
              </div>
            </div>
          ))}
        </div>

        <div>
          <h2 className="text-sm font-medium text-gold mb-2">Execute order</h2>
          <div className="rounded border border-border bg-panel p-3">
            <div className="text-xs uppercase tracking-wider text-muted mb-2">Buy</span>
            <input
              ref={buyQty}
              type="number"
              min="0.0001"
              step="0.0001"
              value={String(buyQty?.current?.value || 1)}
              onChange={onChange}
              className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
            />
            <div className="mt-1 flex items-center justify-between">
              <span className="text-sm font-medium">Quantity</span>
              <span className="text-sm text-muted">1.0</span>
            </div>
            <div className="mt-2">
              <button
                onClick={buy}
                className="rounded bg-gold px-3 py-1.5 text-sm text-black hover:opacity-90"
              >
                Buy
              </button>
            </div>
            <div className="mt-2 text-xs text-muted">
              Risk %:{" "}
              <input
                ref={riskPct}
                type="number"
                min="0"
                max="100"
                step="1"
                value={String(riskPct?.current?.value || 1)}
                onChange={onChange}
                className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="flex gap-2">
        <button
          onClick={reset}
          className="rounded bg-red-500 px-3 py-1.5 text-sm text-white hover:opacity-90"
        >
          Reset account
        </button>
        <button
          onClick={() => window.location.reload()}
          className="rounded bg-gold px-3 py-1.5 text-sm text-black hover:opacity-90"
        >
          Reload page
        </button>
      </div>
    </div>
  );
}