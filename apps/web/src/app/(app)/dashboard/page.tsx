"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Bell,
  CandlestickChart,
  FlaskConical,
  Radio,
  Settings2,
  Wallet,
  Zap,
} from "lucide-react";
import Watchlist from "@/components/Watchlist";
import { ServiceStatus } from "@/components/ServiceStatus";
import { Button, Card, EmptyState, PageHeader, SkeletonRows } from "@/components/ui";
import { fetchHealth, fetchNotifications, fetchPaperAccount, fetchSignals } from "@/lib/api";
import type { Market, Signal } from "@/lib/types";
import { directionBadge, fmtPct, fmtPrice, fmtTime } from "@/lib/format";

type PaperSummary = {
  equity: number;
  balance: number;
  open_positions: { id: string; symbol: string; side: string; unrealized_pnl: number }[];
  starting_balance: number;
};

export default function DashboardPage() {
  const [health, setHealth] = useState<Record<string, string | number> | null>(null);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [paper, setPaper] = useState<PaperSummary | null>(null);
  const [notifications, setNotifications] = useState<Record<string, unknown>[]>([]);
  const [signalsStatus, setSignalsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [notificationsStatus, setNotificationsStatus] = useState<"loading" | "ready" | "error">(
    "loading"
  );
  const [paperLoaded, setPaperLoaded] = useState(false);
  const [market, setMarket] = useState<Market>("crypto");
  const [symbol, setSymbol] = useState("BTC");

  useEffect(() => {
    fetchHealth()
      .then((h) => setHealth(h.services))
      .catch(() => setHealth(null));

    fetchSignals(8)
      .then((s) => {
        setSignals(s.signals);
        setSignalsStatus("ready");
      })
      .catch(() => setSignalsStatus("error"));

    fetchPaperAccount()
      .then((p) => setPaper(p))
      .catch(() => setPaper(null))
      .finally(() => setPaperLoaded(true));

    fetchNotifications(5)
      .then((n) => {
        setNotifications(n.notifications);
        setNotificationsStatus("ready");
      })
      .catch(() => setNotificationsStatus("error"));
  }, []);

  const activeSignals = signals.filter((s) => s.status === "active");
  const pnl = paper ? paper.equity - paper.starting_balance : 0;
  const pnlPct = paper && paper.starting_balance ? (pnl / paper.starting_balance) * 100 : 0;

  return (
    <div className="space-y-5 p-4 md:p-6">
      <PageHeader
        eyebrow="Terminal"
        title="Dashboard"
        description="Multi-market intelligence — live data, deterministic signals, virtual execution."
        actions={
          <Link
            href="/chart"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-gold px-4 py-2 text-sm font-medium text-black transition-colors hover:bg-gold/90"
          >
            <Zap className="h-4 w-4" />
            Open terminal
          </Link>
        }
      />

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi
          icon={<Wallet className="h-4 w-4" />}
          label="Paper equity"
          loading={!paperLoaded && !paper}
          value={paper ? fmtPrice(paper.equity) : "—"}
          sub={paper ? `${fmtPct(pnlPct)} all time` : "Database not connected"}
          tone={pnl >= 0 ? "bull" : "bear"}
        />
        <Kpi
          icon={<Radio className="h-4 w-4" />}
          label="Active signals"
          loading={signalsStatus === "loading"}
          value={String(activeSignals.length)}
          sub={`${signals.length} in recent history`}
        />
        <Kpi
          icon={<CandlestickChart className="h-4 w-4" />}
          label="Open positions"
          loading={!paperLoaded && !paper}
          value={String(paper?.open_positions.length ?? 0)}
          sub={paper ? "virtual account" : "—"}
        />
        <Kpi
          icon={<Bell className="h-4 w-4" />}
          label="Notifications"
          loading={notificationsStatus === "loading"}
          value={
            notificationsStatus === "error"
              ? "—"
              : notifications.length >= 5
                ? "5+"
                : String(notifications.length)
          }
          sub="recent events"
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <Card title="System status" description="Backend service health">
          <ServiceStatus services={health} compact />
        </Card>

        <Card
          title="Recent signals"
          className="lg:col-span-2"
          actions={
            <Link
              href="/signals"
              className="flex items-center gap-1 text-xs text-muted transition-colors hover:text-gold"
            >
              View all <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          <div className="-mx-4 -my-4 divide-y divide-border/60">
            {signalsStatus === "loading" && (
              <div className="p-4">
                <SkeletonRows rows={4} />
              </div>
            )}
            {signalsStatus === "error" && (
              <EmptyState
                icon={<Radio className="h-4 w-4" />}
                title="Could not load signals"
                description="The backend may be restarting — this view refreshes on reload."
              />
            )}
            {signalsStatus === "ready" && signals.length === 0 && (
              <EmptyState
                icon={<Radio className="h-4 w-4" />}
                title="No signals yet"
                description="Run an analysis from the chart terminal to generate your first signal."
                action={
                  <Link href="/chart">
                    <Button variant="gold" size="sm">
                      Open chart terminal
                    </Button>
                  </Link>
                }
              />
            )}
            {signalsStatus === "ready" &&
              signals.slice(0, 6).map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center gap-2 px-4 py-2.5 transition-colors hover:bg-panel-2/50"
                >
                  <span
                    className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${directionBadge(s.direction)}`}
                  >
                    {s.direction}
                  </span>
                  <span className="text-xs font-medium">{s.symbol}</span>
                  <span className="text-[11px] text-muted">{s.strategy_name}</span>
                  <span className="rounded border border-border px-1.5 py-px font-mono text-[10px] text-muted">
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
        </Card>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="h-80">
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

        <Card title="Workspace" description="Jump into a module">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[
              {
                href: "/chart",
                label: "Chart terminal",
                desc: "Live chart + strategy engine",
                icon: CandlestickChart,
              },
              {
                href: "/signals",
                label: "Signal monitor",
                desc: "History & live monitoring",
                icon: Radio,
              },
              {
                href: "/backtest",
                label: "Backtesting",
                desc: "Cost-aware historical tests",
                icon: FlaskConical,
              },
              {
                href: "/paper",
                label: "Paper trading",
                desc: "Virtual account, real prices",
                icon: Wallet,
              },
              {
                href: "/settings",
                label: "Settings",
                desc: "Preferences & notifications",
                icon: Settings2,
              },
            ].map((l) => {
              const Icon = l.icon;
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  className="group flex items-start gap-3 rounded-lg border border-border bg-panel-2/50 px-3 py-2.5 transition-colors hover:border-gold/50 hover:bg-panel-2"
                >
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-panel text-muted transition-colors group-hover:border-gold/40 group-hover:text-gold">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-text">{l.label}</span>
                    <span className="mt-0.5 block text-[11px] text-muted">{l.desc}</span>
                  </span>
                </Link>
              );
            })}
          </div>
          <p className="mt-3 border-t border-border/70 pt-3 text-[11px] text-muted">
            QUONTRA never generates signals from stale or invalid market data.
          </p>
        </Card>
      </div>
    </div>
  );
}

function Kpi({
  icon,
  label,
  value,
  sub,
  tone,
  loading,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  tone?: "bull" | "bear";
  loading?: boolean;
}) {
  return (
    <div className="rounded-xl border border-border bg-panel px-4 py-3.5 shadow-[0_1px_0_0_rgba(255,255,255,0.02)_inset]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
          {label}
        </span>
        <span className="text-muted/70">{icon}</span>
      </div>
      {loading ? (
        <div className="skeleton mt-2 h-7 w-24 rounded" />
      ) : (
        <div
          className={`mt-1.5 font-mono text-2xl font-medium tracking-tight ${
            tone === "bull" ? "text-bull" : tone === "bear" ? "text-bear" : "text-text"
          }`}
        >
          {value}
        </div>
      )}
      {sub && <div className="mt-1 truncate text-[11px] text-muted">{sub}</div>}
    </div>
  );
}
