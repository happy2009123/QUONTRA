"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  RotateCcw,
  RefreshCw,
  Wallet,
} from "lucide-react";
import { useToast } from "@/components/Toast";
import { Badge, Button, Card, EmptyState, Field, PageHeader, SkeletonRows, inputCls } from "@/components/ui";
import {
  closePaperPosition,
  fetchInstruments,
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
  indices: ["SP500", "DJIA", "NIKKEI"],
};

export default function PaperTradingPage() {
  const toast = useToast();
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
  const [orderType, setOrderType] = useState<"market" | "limit">("market");
  const [limitPrice, setLimitPrice] = useState("");
  const [expiresIn, setExpiresIn] = useState<"none" | "1h" | "24h">("none");
  // dynamic instrument list per market — static SYMBOLS is the fallback
  const [marketSymbols, setMarketSymbols] = useState<Record<string, string[]>>({});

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
    if (!symbols.includes(symbol)) setSymbol(symbols[0]);
  }, [symbols, symbol]);

  const submitOrder = useCallback(
    async (orderSide: "buy" | "sell") => {
      setBusy(true);
      setError(null);
      try {
        const limitNum = orderType === "limit" ? Number(limitPrice) : undefined;
        const expiresAt =
          expiresIn === "none"
            ? undefined
            : new Date(
                Date.now() + (expiresIn === "1h" ? 3_600_000 : 86_400_000)
              ).toISOString();
        const res = await placePaperOrder({
          market,
          symbol,
          side: orderSide,
          quantity,
          order_type: orderType,
          price: limitNum !== undefined && Number.isFinite(limitNum) ? limitNum : undefined,
          stop_loss: stopLoss ? Number(stopLoss) : undefined,
          take_profit: takeProfit ? Number(takeProfit) : undefined,
          risk_pct: riskPct,
          idempotency_key: `paper_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          expires_at: expiresAt,
        });
        if (res.order.status === "open") {
          toast.success(`Limit order resting — ${orderSide} ${symbol} @ ${limitPrice}`);
        } else {
          toast.success(
            `${orderSide === "buy" ? "Long" : "Short"} order filled — ${symbol}`
          );
        }
        await refresh();
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Order failed";
        setError(msg);
        toast.error(msg);
      } finally {
        setBusy(false);
      }
    },
    [market, symbol, quantity, orderType, limitPrice, expiresIn, stopLoss, takeProfit, riskPct, refresh, toast]
  );

  const closePosition = useCallback(
    async (id: string) => {
      setBusy(true);
      setError(null);
      try {
        await closePaperPosition(id);
        toast.success("Position closed");
        await refresh();
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Close failed";
        setError(msg);
        toast.error(msg);
      } finally {
        setBusy(false);
      }
    },
    [refresh, toast]
  );

  const reset = useCallback(async () => {
    if (!window.confirm("Reset your paper account? All positions and orders will be deleted."))
      return;
    setBusy(true);
    setError(null);
    try {
      await resetPaperAccount();
      toast.success("Paper account reset");
      await refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Reset failed";
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }, [refresh, toast]);

  if (loading && !account) {
    return (
      <div className="space-y-4 p-4 md:p-6">
        <PageHeader
          eyebrow="Terminal"
          title="Paper trading"
          description="Virtual funds, real prices — practice execution with full risk controls."
        />
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <SkeletonRows rows={5} />
          </Card>
          <Card>
            <SkeletonRows rows={5} />
          </Card>
        </div>
      </div>
    );
  }

  const positions = account?.open_positions ?? [];
  const orders = account?.orders ?? [];
  const pnl = account?.realized_pnl ?? 0;
  const pnlTone = pnl >= 0 ? "text-bull" : "text-bear";

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        eyebrow="Terminal"
        title="Paper trading"
        description="Virtual funds, real prices — practice execution with full risk controls."
        actions={
          <>
            <Button size="sm" onClick={refresh} disabled={busy}>
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin-slow" : ""}`} />
              Refresh
            </Button>
            <Button variant="danger" size="sm" onClick={reset} disabled={busy}>
              <RotateCcw className="h-3.5 w-3.5" />
              Reset account
            </Button>
          </>
        }
      />

      {error && (
        <div className="rounded-lg border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card title="Account" description="Virtual balances">
          <div className="space-y-2 text-sm">
            <Row label="Starting balance" value={fmtPrice(account?.starting_balance)} />
            <Row label="Balance" value={fmtPrice(account?.balance)} />
            <Row label="Available" value={fmtPrice(account?.available_balance ?? account?.balance)} />
            <Row label="Margin held" value={fmtPrice(account?.margin_used ?? 0)} />
            <Row label="Equity (live)" value={fmtPrice(account?.equity)} accent />
            <Row label="Realized P&L" value={fmtPrice(pnl)} className={pnlTone} />
          </div>
          <div className="mt-3 rounded-lg border border-border bg-panel-2 px-3 py-2 text-[11px] text-muted">
            {account?.commission_bps ?? 10} bps commission · {account?.slippage_bps ?? 5}{" "}
            bps slippage · {positions.length} open · {orders.length} orders logged
          </div>
        </Card>

        <Card title="Performance" description="Closed trades">
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <Stat label="Trades" value={String(performance.total_trades ?? 0)} />
            <Stat
              label="Win rate"
              value={
                performance.win_rate !== undefined
                  ? `${(performance.win_rate * 100).toFixed(1)}%`
                  : "—"
              }
            />
            <Stat
              label="Profit factor"
              value={
                performance.profit_factor !== undefined
                  ? performance.profit_factor.toFixed(2)
                  : "—"
              }
            />
            <Stat label="Won" value={String(performance.winning_trades ?? 0)} className="text-bull" />
            <Stat label="Lost" value={String(performance.losing_trades ?? 0)} className="text-bear" />
            <Stat
              label="Net realized"
              value={fmtPrice(performance.net_realized)}
              className={pnlTone}
            />
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={`Open positions (${positions.length})`}>
          {positions.length === 0 ? (
            <EmptyState
              icon={<Wallet className="h-4 w-4" />}
              title="No open positions"
              description="Place a paper order to start tracking live P&L."
            />
          ) : (
            <div className="space-y-2">
              {positions.map((p) => (
                <div
                  key={p.id}
                  className="rounded-lg border border-border bg-panel-2 p-3 transition-colors hover:border-gold/30"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">
                      {p.symbol}{" "}
                      <Badge tone={p.side === "long" ? "bull" : "bear"}>
                        {p.side.toUpperCase()}
                      </Badge>
                    </span>
                    <span className="font-mono text-xs text-muted">
                      {fmtPrice(p.current_price)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-muted">
                    <span>qty {p.quantity}</span>
                    <span>entry {fmtPrice(p.entry_price)}</span>
                    <span>SL {fmtPrice(p.stop_loss)}</span>
                    <span>TP {fmtPrice(p.take_profit)}</span>
                    {p.margin_held ? <span>margin {fmtPrice(p.margin_held)}</span> : null}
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
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={busy}
                      onClick={() => closePosition(p.id)}
                    >
                      Close
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Place paper order" description="Market or limit, optional SL/TP">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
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
                <select
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value)}
                  className={inputCls}
                >
                  {symbols.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Order type">
                <select
                  value={orderType}
                  onChange={(e) => setOrderType(e.target.value as "market" | "limit")}
                  className={inputCls}
                >
                  <option value="market">market</option>
                  <option value="limit">limit</option>
                </select>
              </Field>
              {orderType === "limit" && (
                <Field label="Limit price">
                  <input
                    type="number"
                    min="0.0001"
                    step="0.0001"
                    placeholder="required"
                    value={limitPrice}
                    onChange={(e) => setLimitPrice(e.target.value)}
                    className={inputCls}
                  />
                </Field>
              )}
              <Field label="Quantity">
                <input
                  type="number"
                  min="0.0001"
                  step="0.0001"
                  value={qtyRaw}
                  onChange={(e) => setQtyRaw(e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="Risk % (optional sizing)">
                <input
                  type="number"
                  min="0.1"
                  step="0.1"
                  value={riskPct}
                  onChange={(e) => setRiskPct(Number(e.target.value) || 1)}
                  className={inputCls}
                />
              </Field>
              <Field label="Stop loss">
                <input
                  type="number"
                  placeholder="optional"
                  value={stopLoss}
                  onChange={(e) => setStopLoss(e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="Take profit">
                <input
                  type="number"
                  placeholder="optional"
                  value={takeProfit}
                  onChange={(e) => setTakeProfit(e.target.value)}
                  className={inputCls}
                />
              </Field>
              {orderType === "limit" && (
                <Field label="Expires">
                  <select
                    value={expiresIn}
                    onChange={(e) =>
                      setExpiresIn(e.target.value as "none" | "1h" | "24h")
                    }
                    className={inputCls}
                  >
                    <option value="none">good till filled</option>
                    <option value="1h">1 hour</option>
                    <option value="24h">24 hours</option>
                  </select>
                </Field>
              )}
            </div>
            {orderType === "limit" && !limitPrice && (
              <p className="text-xs text-gold">Enter a limit price to place an order</p>
            )}
            {orderType === "market" && quantity === undefined && !stopLoss && (
              <p className="text-xs text-gold">
                Enter a quantity or a stop loss to place an order
              </p>
            )}
            <div className="flex gap-2">
              <Button
                variant="bull"
                className="flex-1"
                disabled={
                  busy ||
                  (orderType === "limit"
                    ? !limitPrice
                    : quantity === undefined && !stopLoss)
                }
                onClick={() => submitOrder("buy")}
              >
                <ArrowUpRight className="h-4 w-4" />
                Buy / Long
              </Button>
              <Button
                variant="bear"
                className="flex-1"
                disabled={
                  busy ||
                  (orderType === "limit"
                    ? !limitPrice
                    : quantity === undefined && !stopLoss)
                }
                onClick={() => submitOrder("sell")}
              >
                <ArrowDownRight className="h-4 w-4" />
                Sell / Short
              </Button>
            </div>
            <p className="text-[11px] text-muted">
              Virtual funds only · fills include 5 bps slippage + 10 bps commission
            </p>
          </div>
        </Card>
      </div>

      <Card title={`Order history (${orders.length})`}>
        {orders.length === 0 ? (
          <EmptyState
            title="No orders yet"
            description="Your executed paper trades will appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-[10px] font-medium uppercase tracking-wider text-muted">
                  <th className="px-2 py-2">Time</th>
                  <th className="px-2 py-2">Symbol</th>
                  <th className="px-2 py-2">Side</th>
                  <th className="px-2 py-2">Qty</th>
                  <th className="px-2 py-2">Price</th>
                  <th className="px-2 py-2">Fees</th>
                  <th className="px-2 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {orders.slice(0, 50).map((o) => (
                  <tr key={o.id} className="border-t border-border/60 transition-colors hover:bg-panel-2/50">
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
                    <td className="px-2 py-1.5">
                      {o.commission ? fmtPrice(o.commission) : "—"}
                    </td>
                    <td className="px-2 py-1.5">
                      <Badge
                        tone={
                          o.status === "filled"
                            ? "bull"
                            : o.status === "rejected" || o.status === "expired"
                              ? "bear"
                              : o.status === "open" || o.status === "pending"
                                ? "gold"
                                : "muted"
                        }
                      >
                        {o.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Row({
  label,
  value,
  className = "",
  accent = false,
}: {
  label: string;
  value: string;
  className?: string;
  accent?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between rounded-lg px-1 py-1 ${
        accent ? "bg-panel-2 px-3" : ""
      }`}
    >
      <span className="text-xs text-muted">{label}</span>
      <span className={`font-mono text-sm ${className}`}>{value}</span>
    </div>
  );
}

function Stat({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className="rounded-lg border border-border bg-panel-2 px-3 py-2">
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</div>
      <div className={`mt-0.5 font-mono text-sm ${className}`}>{value}</div>
    </div>
  );
}
