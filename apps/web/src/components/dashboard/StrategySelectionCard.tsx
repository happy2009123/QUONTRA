"use client";

import Link from "next/link";
import {
  Activity,
  BarChart3,
  HelpCircle,
  Layers,
  Shield,
  Sparkles,
  TrendingUp,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { Timeframe } from "@/lib/types";
import type { QuickStrategy } from "./AIAnalysisPanel";

export type RiskLevel = "low" | "medium" | "high";

const RISK_LABELS: Record<RiskLevel, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

const KEY_ICONS: Record<string, LucideIcon> = {
  scalp: Zap,
  crt: BarChart3,
  ob: Shield,
  breaker: Shield,
  sr: Shield,
  displacement: TrendingUp,
  swing: TrendingUp,
  swing2: TrendingUp,
  intraday: Zap,
  sma: Activity,
  bb: Activity,
  ema: Activity,
  rsi: Activity,
  sd: Layers,
};

function stratIcon(key: string, category: string): LucideIcon {
  if (KEY_ICONS[key]) return KEY_ICONS[key];
  if (category.includes("Indicator")) return Activity;
  if (category.includes("Smart Money")) return Layers;
  if (category.includes("Price Action")) return TrendingUp;
  return Zap;
}

interface Props {
  strategies: (QuickStrategy & { category: string })[];
  activeKey: string;
  onSelect: (key: string) => void;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  risk: RiskLevel;
  onRiskChange: (r: RiskLevel) => void;
  onRun: () => void;
  analyzing: boolean;
}

const TFS: Timeframe[] = ["1m", "5m", "15m", "30m", "1h", "4h", "1D"];

export function StrategySelectionCard({
  strategies,
  activeKey,
  onSelect,
  timeframe,
  onTimeframeChange,
  risk,
  onRiskChange,
  onRun,
  analyzing,
}: Props) {
  return (
    <section className="flex h-full flex-col rounded-xl border border-border bg-panel p-4">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-text">
          Strategy Selection
          <HelpCircle
            className="h-3.5 w-3.5 text-muted"
            aria-label="Pick risk level, strategy set and timeframe, then run"
          />
        </h2>
        <Link
          href="/backtest"
          className="rounded-full border border-border bg-panel-2 px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-gold/50 hover:text-gold"
        >
          Custom Strategy
        </Link>
      </header>

      {/* quick strategies */}
      <div className="grid grid-cols-3 gap-2">
        {strategies.length === 0 &&
          [0, 1, 2].map((i) => <span key={i} className="skeleton h-16 rounded-lg" />)}
        {strategies.map((s) => {
          const Icon = stratIcon(s.key, s.category);
          const active = s.key === activeKey;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => onSelect(s.key)}
              title={s.name}
              className={`flex flex-col items-center justify-center gap-1.5 rounded-lg border px-2 py-3 text-xs font-medium transition-colors ${
                active
                  ? "border-bull bg-bull/10 text-bull"
                  : "border-border bg-panel-2 text-muted hover:text-text"
              }`}
            >
              <Icon className="h-4 w-4" strokeWidth={1.75} />
              <span className="w-full truncate text-center">{s.name}</span>
            </button>
          );
        })}
      </div>

      {/* timeframe */}
      <div className="mt-3 flex items-center justify-between gap-3">
        <label htmlFor="dash-tf" className="text-xs text-muted">
          Timeframe
        </label>
        <select
          id="dash-tf"
          value={timeframe}
          onChange={(e) => onTimeframeChange(e.target.value as Timeframe)}
          className="flex-1 rounded-lg border border-border bg-panel-2 px-3 py-2 text-sm text-text outline-none focus:border-bull/70"
        >
          {TFS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
          {!TFS.includes(timeframe) && (
            <option value={timeframe}>{timeframe}</option>
          )}
        </select>
      </div>

      {/* risk level */}
      <div className="mt-2 flex items-center justify-between gap-3">
        <label htmlFor="dash-risk" className="text-xs text-muted">
          Risk Level
        </label>
        <select
          id="dash-risk"
          value={risk}
          onChange={(e) => onRiskChange(e.target.value as RiskLevel)}
          className="flex-1 rounded-lg border border-border bg-panel-2 px-3 py-2 text-sm text-text outline-none focus:border-bull/70"
        >
          {(Object.keys(RISK_LABELS) as RiskLevel[]).map((r) => (
            <option key={r} value={r}>
              {r === "low" ? "🛡 Low" : r === "medium" ? "🛡 Medium" : "⚡ High"}
            </option>
          ))}
        </select>
      </div>

      <button
        type="button"
        onClick={onRun}
        disabled={analyzing || strategies.length === 0}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-bull px-4 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-bull/90 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Sparkles className="h-4 w-4" />
        {analyzing ? "Analyzing…" : "Run Analysis"}
      </button>
    </section>
  );
}
