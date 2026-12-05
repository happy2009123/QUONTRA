import { Badge, StatusDot } from "./ui";

const LABELS: Record<string, string> = {
  market_data: "Market data",
  hyperliquid: "Crypto feed",
  india_provider: "India feed",
  forex_provider: "Forex feed",
  ai_provider: "AI engine",
  database: "Database",
  monitor_targets: "Active monitors",
};

type Tone = "bull" | "bear" | "gold" | "muted";

function classify(key: string, raw: string | number): { tone: Tone; text: string } {
  if (key === "monitor_targets") {
    const n = Number(raw) || 0;
    return { tone: n > 0 ? "bull" : "muted", text: n === 1 ? "1 target" : `${n} targets` };
  }
  const v = String(raw).toLowerCase();
  if (/error|fail|unavailable/.test(v)) return { tone: "bear", text: String(raw) };
  if (v.includes("not configured")) {
    // AI is advisory (template explanations still work); data/db gaps are real.
    return key === "ai_provider"
      ? { tone: "gold", text: "Template mode" }
      : { tone: "bear", text: "Not configured" };
  }
  if (/connected|ok|live|ready|rest-only|yahoo|frankfurter/.test(v)) {
    const short =
      key === "market_data" || key === "database"
        ? "Connected"
        : key === "hyperliquid"
          ? /live/.test(v)
            ? "Live"
            : "REST ready"
          : String(raw);
    return { tone: "bull", text: short };
  }
  return { tone: "gold", text: String(raw) };
}

export function ServiceStatus({
  services,
  compact = false,
}: {
  services: Record<string, string | number> | null;
  compact?: boolean;
}) {
  if (!services) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="skeleton h-8 rounded-lg" />
        ))}
      </div>
    );
  }
  const entries = Object.entries(services);
  return (
    <div className={compact ? "space-y-1.5" : "grid grid-cols-1 gap-2 sm:grid-cols-2"}>
      {entries.map(([k, v]) => {
        const { tone, text } = classify(k, v);
        return (
          <div
            key={k}
            className="flex items-center justify-between gap-3 rounded-lg border border-border bg-panel-2 px-3 py-2"
          >
            <span className="flex min-w-0 items-center gap-2 text-xs text-muted">
              <StatusDot tone={tone} />
              <span className="truncate">{LABELS[k] ?? k.replace(/_/g, " ")}</span>
            </span>
            <Badge tone={tone === "muted" ? "muted" : tone}>{text}</Badge>
          </div>
        );
      })}
    </div>
  );
}
