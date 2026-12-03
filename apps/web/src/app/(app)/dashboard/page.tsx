"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Watchlist from "@/components/Watchlist";
import { fetchHealth, fetchNotifications, fetchPaperAccount, fetchSignals } from "@/lib/api";
import type { Market, Signal } from "@/lib/types";
import { directionBadge, fmtPct, fmtPrice, fmtTime } from "@/lib/format";

export default function DashboardPage() {
  const [health, setHealth] = useState<Record<string, string | number> | null>(null);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [paper, setPaper] = useState<{
    equity: number;
    balance: number;
    open_positions: { id: string; symbol: string; side: string; unrealized_pnl: number }[];
    starting_balance: number;
  } | null>(null);
  const [notifications, setNotifications] = useState<Record<string, unknown>[]>([]);
  const [signalsStatus, setSignalsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [notificationsStatus, setNotificationsStatus] = useState<"loading" | "ready" | "error">(
    "loading"
  );
  const [market, setMarket] = useState<Market>("crypto");
  const [symbol, setSymbol] = useState("BTC");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchHealth()
      .then((h) => setHealth(h.services))
      .catch(() => setHealth(null));

    fetchSignals(8)
      .then((s) => {
        setSignals(s.signals);
        setSignalsStatus("ready");
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Failed to load signals");
        setSignalsStatus("error");
      });

    fetchPaperAccount()
      .then((p) => setPaper(p))
      .catch(() => setPaper(null));

    fetchNotifications(5)
      .then((n) => {
        setNotifications(n.notifications);
        setNotificationsStatus("ready");
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Failed to load notifications");
        setNotificationsStatus("error");
      });
  }, []);

  const activeSignals = signals.filter((s) => s.status === "active");
  const pnl = paper ? paper.equity - paper.starting_balance : 0;
  const pnlPct = paper && paper.starting_balance ? (pnl / paper.starting_balance) * 100 : 0;
  const notificationsValue =
    notificationsStatus === "loading"
      ? "Loading…"
      : notificationsStatus === "error"
        ? "—"
        : notifications.length >= 5
          ? "5+"
          : String(notifications.length);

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
          value={notificationsValue}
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
                const sv = String(v);
                const bad =
                  /not configured|error|unavailable|fail/i.test(sv) && !/monitor/i.test(k);
                return (
                  <div key={k} className="flex items-start justify-between gap-3 text-xs">
                    <span className="text-muted">{k.replace(/_/g, " ")}</span>
                    <span className={`text-right ${bad ? "text-bear" : "text-bull"}`}>{sv}</span>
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
            {signalsStatus === "loading" && (
              <div className="px-4 py-6 text-center text-xs text-muted">Loading signals…</div>
            )}
            {signalsStatus === "ready" && signals.length === 0 && (
              <div className="px-4 py-6 text-center text-xs text-muted">
                No signals yet — run an analysis from the{" "}
                <Link href="/chart" className="text-gold hover:underline">
                  chart terminal
                </Link>
                .
              </div>
            )}
            {signalsStatus === "ready" &&
              signals.slice(0, 6).map((s) => (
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
            onMarketChange={(m) => {
              setMarket(m);
              setSymbol("");
            }}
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
