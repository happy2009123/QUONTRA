export function fmtPrice(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  const abs = Math.abs(v);
  if (abs >= 10_000) return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  if (abs >= 100) return v.toFixed(2);
  if (abs >= 1) return v.toFixed(4);
  return v.toFixed(6);
}

/** Dollar-prefixed price with full grouping, e.g. $12,487.32 */
export function fmtUsd(v: number | null | undefined, digits?: number): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  const abs = Math.abs(v);
  const d = digits ?? (abs >= 10_000 ? 2 : abs >= 100 ? 2 : abs >= 1 ? 4 : 6);
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

export function fmtPct(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

export function fmtCompact(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  return v.toFixed(2);
}

export function fmtTime(unixSeconds: number | string | null | undefined): string {
  if (!unixSeconds) return "—";
  const t = typeof unixSeconds === "string" ? Date.parse(unixSeconds) / 1000 : unixSeconds;
  if (!t) return "—";
  return new Date(t * 1000).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtAge(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m`;
  return `${Math.floor(ms / 3_600_000)}h`;
}

export function directionColor(d: string): string {
  if (d === "BUY") return "text-bull";
  if (d === "SELL") return "text-bear";
  if (d === "HOLD") return "text-gold";
  return "text-muted";
}

export function directionBadge(d: string): string {
  if (d === "BUY") return "bg-bull/15 text-bull border-bull/40";
  if (d === "SELL") return "bg-bear/15 text-bear border-bear/40";
  if (d === "HOLD") return "bg-gold/15 text-gold border-gold/40";
  return "bg-panel-2 text-muted border-border";
}
