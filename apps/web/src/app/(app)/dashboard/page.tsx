"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Watchlist from "@/components/Watchlist";
import { fetchHealth, fetchNotifications, fetchPaperAccount, fetchSignals } from "@/lib/api";
import type { Market, Signal } from "@/lib/types";
import { directionBadge, fmtPct, fmtPrice, fmtTime } from "@/lib/format";

export default function DashboardPage() {
  const [health, setHealth] = useState<Record<string, string> | null>(null);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [paper, setPaper] = useState<{
    equity: number;
    balance: number;
    open_positions: { id: string; symbol: string; side: string; unrealized_pnl: number }[];
    starting_balance: number;
  } | null>(null);
  const [notifications, setNotifications] = useState<Record<string, unknown>[]>([]);
  const [market, setMarket] = useState<Market>("crypto");
  const [symbol, setSymbol] = useState("BTC");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetchHealth().catch(() => null),
      fetchSignals(8).catch(() => ({ count: 0, signals: [] })),
      fetchPaperAccount().catch(() => null),
      fetchNotifications(5).catch(() => ({ count: 0, notifications: [] })),
    ])
      .then(([h, s, p, n]) => {
        if (h) setHealth(h.services);
        setSignals(s.signals);
        if (p) setPaper(p);
        setNotifications(n.notifications);
      })
      .catch((e) => setError(e.message));
  }, []);

  const activeSignals = signals.filter((s) => s.status === "active");
  const pnl = paper ? paper.equity - paper.starting_balance : 0;
  const pnlPct = paper && paper.starting_balance ? (pnl / paper.starting_balance) * 100 : 0;

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">Dashboard</h1>
          <p className="text-xs text-muted">
            Multi-market trading intelligence · live data · deterministic signals
          </p>
        </div>
        <Link
          href="/chart"
          className="rounded bg-gold px-4 py-2 text-sm font-medium text-black hover:opacity-90"
        >
          Open terminal
        </Link>
      </div>

      {error && (
        <div className="rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
          {error}
        </div>
      )}

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Paper equity"
          value={paper ? fmtPrice(paper.equity) : "—"}
          sub={paper ? `${fmtPct(pnlPct)} all time` : "connect database"}
          tone={pnl >= 0 ? "bull" : "bear"}
        />
        <Kpi
          label="Active signals"
          value={String(activeSignals.length)}
          sub={`${signals.length} in recent history`}
        />
        <Kpi
          label="Open positions"
          value={String(paper?.open_positions.length ?? 0)}
          sub={paper ? "virtual account" : "—"}
        />
        <Kpi
          label="Notifications"
          value={String(notifications.length)}
          sub="recent events"
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        {/* services */}
        <div className="rounded-lg border border-border bg-panel">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-medium text-gold">System status</h2>
          </div>
          <div className="space-y-2 px-4 py-3">
            {health ? (
              Object.entries(health).map(([k, v]) => {
                const bad =
                  /not configured|error|fail/i.test(v) && !/monitor/i.test(k);
                return (
                  <div key={k} className="flex items-start justify-between gap-3 text-xs">
                    <span className="text-muted">{k.replace(/_/g, " ")}</span>
                    <span className={`text-right ${bad ? "text-gold" : "text-bull"}`}>{v}</span>
                  </div>
                );
              })
            ) : (
              <div className="text-xs text-muted">Loading service status…</div>
            )}
          </div>
        </div>

        {/* active signals */}
        <div className="rounded-lg border border-border bg-panel lg:col-span-2">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h2 className="text-sm font-medium text-gold">Recent signals</h2>
            <Link href="/signals" className="text-xs text-muted hover:text-gold">
              view all →
            </Link>
          </div>
          <div className="divide-y divide-border/60">
            {signals.length === 0 && (
              <div className="px-4 py-6 text-center text-xs text-muted">
                No signals yet — run an analysis from the{" "}
                <Link href="/chart" className="text-gold hover:underline">
                  chart terminal
                </Link>
                .
              </div>
            )}
            {signals.slice(0, 6).map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
                <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${directionBadge(s.direction)}`}>
                  {s.direction}
                </span>
                <span className="text-xs font-medium">{s.symbol}</span>
                <span className="text-[10px] text-muted">{s.strategy_name}</span>
                <span className="rounded border border-border px-1 text-[10px] text-muted">
                  {s.timeframe}
                </span>
                <span className="ml-auto font-mono text-[11px] text-muted">
                  {s.entry != null ? fmtPrice(s.entry) : "—"}
                </span>
                <span className="font-mono text-[11px] text-muted">
                  {s.created_at ? fmtTime(s.created_at) : "—"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="h-72">
          <Watchlist
            market={market}
            onMarketChange={setMarket}
            selected={symbol}
            onSelect={setSymbol}
          />
        </div>

        <div className="rounded-lg border border-border bg-panel">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-medium text-gold">Workspace</h2>
          </div>
          <div className="grid grid-cols-2 gap-2 p-4">
            {[
              { href: "/chart", label: "Chart terminal", desc: "Live chart + strategy engine" },
              { href: "/signals", label: "Signal monitor", desc: "History & live monitoring" },
              { href: "/backtest", label: "Backtesting", desc: "Cost-aware historical tests" },
              { href: "/paper", label: "Paper trading", desc: "Virtual account, real prices" },
              { href: "/settings", label: "Settings", desc: "Preferences & notifications" },
            ].map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="rounded border border-border px-3 py-2.5 transition-colors hover:border-gold/50 hover:bg-panel-2"
              >
                <div className="text-xs font-medium text-text">{l.label}</div>
                <div className="mt-0.5 text-[10px] text-muted">{l.desc}</div>
              </Link>
            ))}
          </div>
          <div className="border-t border-border px-4 py-3 text-[11px] text-muted">
            QUONTRA never generates signals from stale or invalid market data.
          </div>
        </div>
      </div>
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "bull" | "bear";
}) {
  return (
    <div className="rounded-lg border border-border bg-panel px-4 py-3">
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div
        className={`mt-1 font-mono text-xl ${
          tone === "bull" ? "text-bull" : tone === "bear" ? "text-bear" : "text-text"
        }`}
      >
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[10px] text-muted">{sub}</div>}
    </div>
  );
}
