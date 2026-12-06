"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell, Maximize2 } from "lucide-react";
import { fetchHealth, fetchNotifications } from "@/lib/api";
import { fmtUsd } from "@/lib/format";
import { StatusDot } from "./ui";
import { CoinIcon } from "./dashboard/bits";
import { useMarketSnapshot } from "./dashboard/useSnapshot";

type FeedState = "live" | "degraded" | "offline" | "checking";

export function TopBar({ className = "" }: { className?: string }) {
  const [feed, setFeed] = useState<FeedState>("checking");
  const [notifCount, setNotifCount] = useState(0);
  const snap = useMarketSnapshot("crypto", {
    limit: 3,
    preferred: ["BTC", "ETH", "SOL"],
    refreshMs: 60_000,
  });

  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const h = await fetchHealth();
        if (!alive) return;
        const svcs = Object.values(h.services ?? {});
        const bad = svcs.filter((v) => /error|unavailable|failed/i.test(String(v))).length;
        setFeed(bad > 0 ? "degraded" : "live");
      } catch {
        if (alive) setFeed("offline");
      }
    };
    check();
    const id = window.setInterval(check, 60_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    fetchNotifications(50)
      .then((n) => alive && setNotifCount(n.notifications.length))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const feedMeta: Record<FeedState, { label: string; tone: "bull" | "bear" | "gold" | "muted" }> = {
    live: { label: "Data feeds live", tone: "bull" },
    degraded: { label: "Partial degradation", tone: "gold" },
    offline: { label: "Backend offline", tone: "bear" },
    checking: { label: "Checking feeds…", tone: "muted" },
  };
  const meta = feedMeta[feed];

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => undefined);
    } else {
      document.exitFullscreen?.().catch(() => undefined);
    }
  };

  return (
    <header
      className={`sticky top-0 z-30 h-12 items-center justify-between gap-4 border-b border-border bg-panel/85 px-4 backdrop-blur ${className}`}
    >
      {/* ticker chips */}
      <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
        {snap.loading && snap.rows.length === 0 && (
          <>
            {[0, 1, 2].map((i) => (
              <span key={i} className="skeleton h-7 w-40 rounded-full" />
            ))}
          </>
        )}
        {snap.rows.map((r) => {
          const up = r.change24h >= 0;
          return (
            <span
              key={r.symbol}
              className="flex shrink-0 items-center gap-2 rounded-full border border-border bg-panel-2 px-2.5 py-1"
              title={`${r.display} — 24h change`}
            >
              <CoinIcon symbol={r.symbol} size={18} />
              <span className="text-[11px] font-semibold text-text">
                {r.symbol.split(/[:/]/)[0].toUpperCase()}
              </span>
              <span className="font-mono text-[11px] text-text/90 tabular-nums">
                {fmtUsd(r.last)}
              </span>
              <span
                className={`flex items-center gap-0.5 font-mono text-[11px] tabular-nums ${
                  up ? "text-bull" : "text-bear"
                }`}
              >
                <span aria-hidden="true">{up ? "▲" : "▼"}</span>
                {Math.abs(r.change24h).toFixed(2)}%
              </span>
            </span>
          );
        })}
      </div>

      {/* status + actions */}
      <div className="flex shrink-0 items-center gap-2.5">
        <span
          className="hidden items-center gap-1.5 rounded-full border border-bull/40 bg-bull/10 px-3 py-1 text-[11px] font-medium text-bull sm:flex"
          title={`Backend health: ${feed}`}
        >
          <StatusDot tone={meta.tone} />
          {meta.label}
        </span>
        <Link
          href="/settings"
          className="relative rounded-lg p-2 text-muted transition-colors hover:bg-panel-2 hover:text-text"
          title="Alerts"
        >
          <Bell className="h-4 w-4" strokeWidth={1.75} />
          {notifCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-bear px-1 font-mono text-[9px] font-semibold text-white">
              {notifCount > 9 ? "9+" : notifCount}
            </span>
          )}
        </Link>
        <button
          type="button"
          onClick={toggleFullscreen}
          className="rounded-lg p-2 text-muted transition-colors hover:bg-panel-2 hover:text-text"
          title="Fullscreen"
        >
          <Maximize2 className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>
    </header>
  );
}
