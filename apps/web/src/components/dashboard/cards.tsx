"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Crown,
  Flame,
  Gauge,
  Newspaper,
  Pause,
  Search,
  TrendingDown,
  TrendingUp,
  Zap,
} from "lucide-react";
import { useToast } from "@/components/Toast";
import { Badge } from "@/components/ui";
import { CoinIcon, Sparkline } from "./bits";
import type { SnapRow } from "./useSnapshot";
import type { Achievement, FeedItem } from "@/lib/api";
import { fmtPct, fmtTime, fmtUsd } from "@/lib/format";
import { fetchAchievements } from "@/lib/api";
import { fetchFeed } from "@/lib/api";
import type { CurvePoint } from "./SignalsPortfolio";

/* ------------------------------------------------------------- header KPIs */

export function PortfolioValueCard({
  equity,
  starting,
  curve,
  loading,
}: {
  equity: number | null;
  starting: number | null;
  curve: CurvePoint[];
  loading: boolean;
}) {
  const pct =
    equity != null && starting ? ((equity - starting) / starting) * 100 : null;
  const up = (pct ?? 0) >= 0;
  return (
    <div className="flex w-56 items-center gap-3 rounded-xl border border-border bg-panel px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-medium text-muted">Portfolio Value</div>
        {loading && equity == null ? (
          <div className="skeleton mt-1.5 h-7 w-28 rounded" />
        ) : (
          <div className="mt-0.5 truncate font-mono text-xl font-semibold text-text">
            {fmtUsd(equity)}
          </div>
        )}
        <div
          className={`mt-0.5 text-[11px] font-semibold ${up ? "text-bull" : "text-bear"}`}
        >
          {up ? "▲" : "▼"} {fmtPct(pct ?? 0)}
        </div>
      </div>
      <div className="w-20 shrink-0">
        <Sparkline
          data={(curve.length > 1 ? curve.map((p) => p.e) : [starting ?? 0, equity ?? 0])}
          height={40}
          color={up ? "#16c784" : "#ea3943"}
        />
      </div>
    </div>
  );
}

export function TodaysPnlCard({
  pnl,
  balance,
  todayPoints,
  loading,
}: {
  pnl: number;
  balance: number | null;
  /** cumulative realized P&L of today's closes (real, oldest first) */
  todayPoints: number[];
  loading: boolean;
}) {
  const pct = balance ? (pnl / balance) * 100 : 0;
  const up = pnl >= 0;
  const data = todayPoints.length >= 2 ? todayPoints : [0, pnl];
  return (
    <div className="flex w-56 items-center gap-3 rounded-xl border border-border bg-panel px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-medium text-muted">Today&apos;s P&amp;L</div>
        {loading && balance == null ? (
          <div className="skeleton mt-1.5 h-7 w-24 rounded" />
        ) : (
          <div
            className={`mt-0.5 truncate font-mono text-xl font-semibold ${
              up ? "text-bull" : "text-bear"
            }`}
          >
            {pnl >= 0 ? "+" : ""}
            {fmtUsd(pnl)}
          </div>
        )}
        <div
          className={`mt-0.5 text-[11px] font-semibold ${up ? "text-bull" : "text-bear"}`}
        >
          {up ? "▲" : "▼"} {fmtPct(pct)}
        </div>
      </div>
      <div className="w-20 shrink-0">
        <Sparkline data={data} height={40} color={up ? "#16c784" : "#ea3943"} />
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- watchlist */

export function WatchlistCard({
  rows,
  selected,
  onSelect,
  loading,
}: {
  rows: SnapRow[];
  selected: string;
  onSelect: (s: string) => void;
  loading: boolean;
}) {
  const [q, setQ] = useState("");
  const filtered = q
    ? rows.filter((r) =>
        (r.symbol + r.display).toLowerCase().includes(q.toLowerCase())
      )
    : rows;

  return (
    <section className="flex h-full flex-col rounded-xl border border-border bg-panel p-4">
      <header className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-text">Watchlist</h2>
        <div className="flex items-center gap-1.5">
          <span className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search"
              className="w-24 rounded-md border border-border bg-panel-2 py-1 pl-7 pr-2 text-[11px] text-text outline-none placeholder:text-muted/70 focus:border-bull/60"
            />
          </span>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && rows.length === 0 && (
          <div className="space-y-2 py-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-9 rounded-lg" />
            ))}
          </div>
        )}
        <table className="w-full text-xs">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-muted">
              <th className="pb-1 text-left font-medium">Symbol</th>
              <th className="pb-1 text-right font-medium">Price</th>
              <th className="pb-1 text-right font-medium">24h %</th>
              <th className="pb-1 text-right font-medium">Trend</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const base = r.symbol.split(/[:/]/)[0].toUpperCase();
              const up = r.change24h >= 0;
              const active = r.symbol === selected;
              return (
                <tr
                  key={r.symbol}
                  onClick={() => onSelect(r.symbol)}
                  className={`cursor-pointer border-t border-border/50 transition-colors ${
                    active ? "bg-panel-2" : "hover:bg-panel-2/60"
                  }`}
                >
                  <td className="py-2 pr-2">
                    <span className="flex items-center gap-2">
                      <CoinIcon symbol={r.symbol} size={20} />
                      <span
                        className={`font-medium ${active ? "text-bull" : "text-text"}`}
                      >
                        {base}
                      </span>
                    </span>
                  </td>
                  <td className="py-2 text-right font-mono text-text/90">
                    {fmtUsd(r.last)}
                  </td>
                  <td
                    className={`py-2 text-right font-mono font-semibold ${
                      up ? "text-bull" : "text-bear"
                    }`}
                  >
                    {fmtPct(r.change24h)}
                  </td>
                  <td className="py-2 pl-2">
                    <span className="block w-16">
                      <Sparkline
                        data={r.closes}
                        height={20}
                        color={up ? "#16c784" : "#ea3943"}
                      />
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!loading && filtered.length === 0 && (
          <p className="py-4 text-center text-xs text-muted">No matches.</p>
        )}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- scanner */

export function ScannerCard({
  rows,
  loading,
}: {
  rows: SnapRow[];
  loading: boolean;
}) {
  const [tab, setTab] = useState<"gainers" | "losers" | "hot">("gainers");

  const list = useMemo(() => {
    if (tab === "gainers")
      return [...rows].sort((a, b) => b.change24h - a.change24h).slice(0, 5);
    if (tab === "losers")
      return [...rows].sort((a, b) => a.change24h - b.change24h).slice(0, 5);
    return [...rows].sort((a, b) => b.volume24h - a.volume24h).slice(0, 5);
  }, [rows, tab]);

  const tabs: { key: typeof tab; label: string }[] = [
    { key: "gainers", label: "Gainers" },
    { key: "losers", label: "Losers" },
    { key: "hot", label: "Hot" },
  ];

  return (
    <section
      id="scanner"
      className="flex h-full flex-col scroll-mt-16 rounded-xl border border-border bg-panel p-4"
    >
      <header className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-text">
          <Gauge className="h-4 w-4 text-bull" />
          Market Scanner
        </h2>
        <span className="text-[10px] text-muted">24h</span>
      </header>

      <div className="mb-2 flex gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
              tab === t.key
                ? "bg-bull text-black"
                : "border border-border bg-panel-2 text-muted hover:text-text"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1">
        {loading && rows.length === 0 && (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-9 rounded-lg" />
            ))}
          </div>
        )}
        <table className="w-full text-xs">
          <tbody>
            {list.map((r) => {
              const base = r.symbol.split(/[:/]/)[0].toUpperCase();
              const up = r.change24h >= 0;
              return (
                <tr key={r.symbol} className="border-b border-border/40 last:border-0">
                  <td className="py-2 pr-2">
                    <span className="flex items-center gap-2">
                      <CoinIcon symbol={r.symbol} size={18} />
                      <span className="font-medium text-text">{base}</span>
                    </span>
                  </td>
                  <td className="py-2 text-right font-mono text-text/80">
                    {fmtUsd(r.last)}
                  </td>
                  <td
                    className={`py-2 pl-2 text-right font-mono font-semibold ${
                      up ? "text-bull" : "text-bear"
                    }`}
                  >
                    {fmtPct(r.change24h)}
                  </td>
                  <td className="w-16 py-2 pl-2">
                    <Sparkline
                      data={r.closes}
                      height={18}
                      color={up ? "#16c784" : "#ea3943"}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------- insights */

export function InsightsCard({
  rows,
  refreshedAt,
}: {
  rows: SnapRow[];
  refreshedAt: number | null;
}) {
  const insights = useMemo(() => {
    if (rows.length < 2) return [];
    const sorted = [...rows].sort((a, b) => b.change24h - a.change24h);
    const top = sorted[0];
    const worst = sorted[sorted.length - 1];
    const btc =
      rows.find((r) => r.symbol.split(/[:/]/)[0].toUpperCase() === "BTC") ?? null;
    const items: { icon: typeof TrendingUp; title: string; sub: string }[] = [];

    items.push({
      icon: top.change24h >= 0 ? TrendingUp : TrendingDown,
      title: `${top.symbol.split(/[:/]/)[0].toUpperCase()} ${
        top.change24h >= 0 ? "leads" : "least weak"
      } at ${fmtPct(top.change24h)} in 24h`,
      sub: `Top of ${rows.length} tracked instruments — QUONTRA data feed`,
    });

    if (btc) {
      items.push({
        icon: btc.change24h >= 0 ? TrendingUp : TrendingDown,
        title: `BTC ${btc.change24h >= 0 ? "holds" : "slips"} ${fmtPct(btc.change24h)} over 24h`,
        sub:
          btc.change24h >= 0
            ? "Momentum favors buyers while price stays above the 24h open"
            : "Sellers in control below the 24h open — wait for confirmation",
      });
    }

    if (worst.change24h < 0 && worst.symbol !== top.symbol) {
      items.push({
        icon: TrendingDown,
        title: `${worst.symbol.split(/[:/]/)[0].toUpperCase()} lags at ${fmtPct(worst.change24h)}`,
        sub: "Weakest of the tracked majors — defensive posture preferred",
      });
    }
    return items.slice(0, 3);
  }, [rows]);

  const updated = refreshedAt
    ? new Date(refreshedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

  return (
    <section className="flex h-full flex-col rounded-xl border border-border bg-panel p-4">
      <header className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-text">
          <Newspaper className="h-4 w-4 text-gold" />
          News &amp; Insights
        </h2>
        <Link
          href="/signals"
          className="flex items-center gap-1 text-xs text-bull transition-colors hover:text-bull/80"
        >
          See All <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </header>

      <div className="flex-1 space-y-2.5">
        {insights.length === 0 && (
          <p className="py-6 text-center text-xs text-muted">
            Loading market insights…
          </p>
        )}
        {insights.map((it, i) => {
          const Icon = it.icon;
          return (
            <article key={i} className="flex gap-2.5 rounded-lg border border-border/70 bg-panel-2/40 p-2.5">
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                  i === 0
                    ? "border-bull/40 bg-bull/10 text-bull"
                    : "border-gold/40 bg-gold/10 text-gold"
                }`}
              >
                <Icon className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-medium leading-snug text-text">
                  {it.title}
                </p>
                <p className="mt-0.5 text-[10px] leading-snug text-muted">
                  {it.sub}
                </p>
                <p className="mt-1 text-[10px] text-muted/70">
                  Updated {updated} · QUONTRA Data
                </p>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------- quick actions */

export function QuickActionsCard() {
  const actions = [
    {
      label: "Buy",
      icon: ArrowUp,
      href: "/paper",
      cls: "border-bull/50 bg-bull/10 text-bull hover:bg-bull/20",
      title: "Open a long in the paper account",
    },
    {
      label: "Sell",
      icon: ArrowDown,
      href: "/paper",
      cls: "border-bear/50 bg-bear/10 text-bear hover:bg-bear/20",
      title: "Open a short in the paper account",
    },
    {
      label: "Hold",
      icon: Pause,
      href: "/chart",
      cls: "border-[#8b5cf6]/50 bg-[#8b5cf6]/10 text-[#a78bfa] hover:bg-[#8b5cf6]/20",
      title: "Study the chart before acting",
    },
  ];
  return (
    <section className="flex h-full flex-col rounded-xl border border-border bg-panel p-4">
      <header className="mb-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-text">
          <Zap className="h-4 w-4 text-bull" /> Quick Actions
        </h2>
      </header>
      <div className="grid flex-1 grid-cols-3 gap-2">
        {actions.map((a) => {
          const Icon = a.icon;
          return (
            <Link
              key={a.label}
              href={a.href}
              title={a.title}
              className={`flex flex-col items-center justify-center gap-2 rounded-xl border px-2 py-4 text-sm font-semibold transition-colors ${a.cls}`}
            >
              <Icon className="h-6 w-6" strokeWidth={2.25} />
              {a.label}
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------- pro */

export function ProCard() {
  const toast = useToast();
  const features = ["Advanced AI Models", "Unlimited Analysis", "Priority Support"];
  return (
    <section className="relative flex h-full flex-col overflow-hidden rounded-xl border border-gold/50 bg-gradient-to-br from-gold/15 via-gold/[0.04] to-transparent p-4">
      <header className="flex items-center gap-2">
        <Crown className="h-5 w-5 text-gold" />
        <h2 className="text-sm font-semibold text-gold">QUONTRA Pro</h2>
      </header>
      <p className="mt-1 text-xs text-muted">Unlock Pro Features:</p>
      <ul className="mt-2 flex-1 space-y-1.5">
        {features.map((f) => (
          <li key={f} className="flex items-center gap-2 text-xs text-text/90">
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-bull/15 text-[10px] font-bold text-bull">
              ✓
            </span>
            {f}
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() =>
          toast.info("Premium plans launching soon — you're on the free Pro trial")
        }
        className="mt-3 w-full rounded-lg bg-gold px-3 py-2.5 text-xs font-semibold text-black transition-colors hover:bg-gold/90"
      >
        Upgrade Now →
      </button>
    </section>
  );
}

/* ------------------------------------------------------- streak / pro pill */

export function StreakPill({ days }: { days: number }) {
  return (
    <span className="flex items-center gap-1.5 rounded-full border border-border bg-panel-2 px-3 py-1.5 text-xs font-medium text-text">
      <Flame className="h-3.5 w-3.5 text-orange-400" />
      {days} Day Streak
    </span>
  );
}

export function ProTraderPill() {
  return (
    <span className="flex items-center gap-1.5 rounded-full border border-gold/50 bg-gold/10 px-3 py-1.5 text-xs font-semibold text-gold">
      <Crown className="h-3.5 w-3.5" />
      Pro Trader
    </span>
  );
}

export function AchievementsCard() {
  const [achievements, setAchievements] = useState<Achievement[]>([]);
  const [newAchievements, setNewAchievements] = useState<string[]>([]);
  const [streakDays, setStreakDays] = useState<string[]>([]);
  const [streakCount, setStreakCount] = useState(0);
  useEffect(() => {
    void (async () => {
      const data = await fetchAchievements();
      setAchievements(data.unlocked);
      setNewAchievements(data.new);
      setStreakDays(data.streak_days);
      setStreakCount(data.streak_count);
    })();
  }, []);
  const unlocked = achievements.reduce((acc, a) => {
    acc[a.key] = true;
    return acc;
  }, {} as Record<string, boolean>);
  return (
    <div className="rounded-lg border border-border bg-panel px-4 py-3">
      <div className="flex items-center gap-2 mb-3">
        <Flame className="h-3.5 w-3.5 text-gold" />
        <span className="text-sm font-medium text-text">Achievements</span>
        <span className="text-[10px] text-muted">{streakCount ? `${streakCount}+` : ""} streak</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {Object.keys(achievements).map((key) => {
          const metadata: Record<string, { label: string; desc: string }> = {
            first_signal: { label: "First Signal", desc: "Generated your first analysis signal" },
            first_backtest: { label: "First Backtest", desc: "Run your first backtest" },
            first_paper_trade: { label: "First Paper Trade", desc: "Opened your first paper position" },
            ten_wins: { label: "10 Winning Trades", desc: "Closed 10 winning paper trades" },
            profitable_paper: { label: "Profitable Paper", desc: "Made net positive P&L in paper trading" },
            seven_day_streak: { label: "7-Day Streak", desc: "7 consecutive days using QUONTRA" },
            thirty_day_streak: { label: "30-Day Streak", desc: "30 consecutive days using QUONTRA" },
          };
          const meta = metadata[key];
          return (
            <div
              key={key}
              className="rounded-lg border border-border bg-panel/50 p-2 text-[10px] text-muted"
            >
              <div className="flex items-center gap-2 mb-1">
                <span className={unlocked[key] ? "text-bull" : "text-muted"}>
                  {unlocked[key] ? "✓" : "○"}
                </span>
                <span>{meta?.label}</span>
              </div>
              {meta?.desc && (
                <p className="text-[11px] text-muted/80 line-clamp-1">{meta?.desc}</p>
              )}
            </div>
          );
        })}
      </div>
      {newAchievements.length > 0 && (
        <div className="mt-2 pt-2 border-t border-border/20 text-[10px] text-gold">
          {newAchievements.map((k) => (
            <span key={k} className="inline-block animate-fade-in">
              {k.replace(/_/g, " ")}
            </span>
          ))}
        </div>
      )}
      <div className="mt-2 text-[10px] text-muted">
        Streak: {streakDays.length} visits this streak cycle
      </div>
    </div>
  );
}

export function ActivityFeedCard({limit = 15}) {
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [count, setCount] = useState(0);
  useEffect(() => {
    void (async () => {
      const data = await fetchFeed(limit);
      setFeed(data.feed);
      setCount(data.count);
    })();
  }, [limit]);
  if (count === 0) return null;
  return (
    <div className="rounded-lg border border-border bg-panel px-4 py-3">
      <div className="flex items-center gap-2 mb-3">
        <Zap className="h-3.5 w-3.5 text-gold" />
        <span className="text-sm font-medium text-text">Activity Feed</span>
        <span className="text-[10px] text-muted">{count} new</span>
      </div>
      <div className="space-y-2 max-h-[200px] overflow-y-auto">
        {feed.map((item) => {
          const truncate = (s: string) => s.length > 40 ? s.substring(0, 37) + "..." : s;
          const kindBadge = item.kind === "signal"
            ? <Badge className="text-bull">signal</Badge>
            : item.kind === "alert"
              ? <Badge className="text-bear">alert</Badge>
              : <Badge>{item.kind || "update"}</Badge>;
          return (
            <div
              key={item.id}
              className="flex items-center gap-2 px-2 py-1 rounded-sm border border-border/20 bg-panel/50 text-[10px] text-muted"
            >
              {kindBadge}
              <span className="truncate flex-1">{truncate(item.title)}</span>
              <span className="text-xs">{fmtTime(item.created_at)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
