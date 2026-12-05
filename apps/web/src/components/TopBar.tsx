"use client";

import { useEffect, useState } from "react";
import { fetchHealth } from "@/lib/api";
import { StatusDot } from "./ui";

type FeedState = "live" | "degraded" | "offline" | "checking";

export function TopBar({ className = "" }: { className?: string }) {
  const [clock, setClock] = useState<string | null>(null);
  const [feed, setFeed] = useState<FeedState>("checking");

  useEffect(() => {
    const tick = () => setClock(new Date().toISOString().slice(11, 19));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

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

  const feedMeta: Record<FeedState, { label: string; tone: "bull" | "bear" | "gold" | "muted" }> = {
    live: { label: "Data feeds live", tone: "bull" },
    degraded: { label: "Partial degradation", tone: "gold" },
    offline: { label: "Backend offline", tone: "bear" },
    checking: { label: "Checking feeds…", tone: "muted" },
  };
  const meta = feedMeta[feed];

  return (
    <header
      className={`sticky top-0 z-30 h-12 items-center justify-between border-b border-border bg-panel/85 px-5 backdrop-blur ${className}`}
    >
      <div className="flex items-center gap-2 text-xs text-muted">
        <span className="hidden lg:inline">Multi-market intelligence terminal</span>
        <span className="lg:hidden">QUONTRA</span>
      </div>
      <div className="flex items-center gap-4">
        <span
          className="flex items-center gap-1.5 rounded-full border border-border bg-panel-2 px-2.5 py-1 text-[11px] font-medium text-muted"
          title={`Backend health: ${feed}`}
        >
          <StatusDot tone={meta.tone} />
          {meta.label}
        </span>
        <span className="font-mono text-[11px] tracking-wider text-muted tabular-nums">
          {clock ?? "--:--:--"} <span className="text-muted/60">UTC</span>
        </span>
      </div>
    </header>
  );
}
