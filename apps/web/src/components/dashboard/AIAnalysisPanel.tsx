"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  ChevronRight,
  Minus,
} from "lucide-react";
import SignalCard from "@/components/SignalCard";
import type { AnalyzeResponse } from "@/lib/api";
import { fmtUsd } from "@/lib/format";

export interface QuickStrategy {
  key: string;
  name: string;
}

interface Props {
  strategies: QuickStrategy[];
  activeKey: string;
  onTabChange: (key: string) => void;
  analysis: AnalyzeResponse | null;
  analyzing: boolean;
}

export function AIAnalysisPanel({
  strategies,
  activeKey,
  onTabChange,
  analysis,
  analyzing,
}: Props) {
  const [showFull, setShowFull] = useState(false);
  const s = analysis?.signal;
  const dir = s?.direction ?? "NO TRADE";
  const isBuy = dir === "BUY";
  const isSell = dir === "SELL";
  const toneText = isBuy ? "text-bull" : isSell ? "text-bear" : "text-gold";
  const toneBorder = isBuy ? "border-bull" : isSell ? "border-bear" : "border-gold";
  const toneBg = isBuy ? "bg-bull/10" : isSell ? "bg-bear/10" : "bg-gold/10";

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-panel">
      <header className="flex items-center justify-between border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-text">
          <Bot className="h-4 w-4 text-bull" />
          AI Market Analysis
        </h2>
        <span className="flex items-center gap-1.5 rounded-full border border-bull/40 bg-bull/10 px-2.5 py-0.5 text-[11px] font-medium text-bull">
          <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-bull" />
          Live
        </span>
      </header>

      {/* strategy tabs */}
      <div className="flex gap-1.5 border-b border-border px-3 py-2.5">
        {strategies.length === 0 && (
          <span className="skeleton h-8 flex-1 rounded-lg" />
        )}
        {strategies.map((st) => (
          <button
            key={st.key}
            type="button"
            onClick={() => onTabChange(st.key)}
            className={`flex-1 truncate rounded-lg px-2 py-2 text-xs font-medium transition-colors ${
              st.key === activeKey
                ? "bg-bull text-black"
                : "border border-border bg-panel-2 text-muted hover:text-text"
            }`}
            title={st.name}
          >
            {st.name}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {analyzing && !s && (
          <div className="space-y-3">
            <div className="skeleton h-14 w-40 rounded-lg" />
            <div className="skeleton h-4 w-full rounded" />
            <div className="skeleton h-4 w-3/4 rounded" />
            <div className="skeleton h-20 w-full rounded-lg" />
          </div>
        )}

        {!analyzing && !s && (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <Bot className="h-8 w-8 text-muted/60" />
            <p className="text-sm text-text">No analysis yet</p>
            <p className="max-w-[240px] text-xs text-muted">
              Pick a strategy and press Run Analysis — signals come from live,
              validated market data.
            </p>
          </div>
        )}

        {s && (
          <div className="animate-fade-in space-y-4">
            {/* direction + confidence */}
            <div className="flex items-center gap-4">
              <span
                className={`flex h-14 w-14 items-center justify-center rounded-full border-2 ${toneBorder} ${toneBg}`}
              >
                {isBuy && <ArrowUpRight className={`h-7 w-7 ${toneText}`} strokeWidth={2.5} />}
                {isSell && <ArrowDownRight className={`h-7 w-7 ${toneText}`} strokeWidth={2.5} />}
                {!isBuy && !isSell && <Minus className={`h-7 w-7 ${toneText}`} strokeWidth={2.5} />}
              </span>
              <span className={`text-3xl font-bold tracking-tight ${toneText}`}>{dir}</span>
              <span className="ml-auto rounded-full border border-gold/60 bg-gold/10 px-3 py-1 text-xs font-semibold text-gold">
                Confidence: {s.confidence}%
              </span>
            </div>

            {/* levels */}
            <div className="space-y-1.5 text-sm">
              {(s.direction === "BUY" || s.direction === "SELL") && (
                <>
                  <Row label="Entry Price" value={fmtUsd(s.entry)} />
                  <Row label="Stop Loss" value={fmtUsd(s.stop_loss)} tone="text-bear" />
                  {s.targets.length > 0 ? (
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-muted">Target 1:</span>
                      <span className="font-mono font-medium text-bull">
                        {fmtUsd(s.targets[0])}
                      </span>
                      <span className="text-muted">|</span>
                      <span className="text-muted">Target 2:</span>
                      <span className="font-mono font-medium text-bull">
                        {fmtUsd(s.targets[1] ?? null)}
                      </span>
                    </div>
                  ) : (
                    <Row label="Targets" value="—" tone="text-muted" />
                  )}
                </>
              )}
              {(s.direction === "HOLD" || s.direction === "NO TRADE") && (
                <p className="text-sm text-muted">
                  No valid setup on this timeframe — the strategy wants wait-for-confirmation
                  conditions before entry.
                </p>
              )}
            </div>

            {/* analysis blurb */}
            <div className="flex gap-3 rounded-lg border border-border bg-panel-2/60 p-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-bull/40 bg-bull/10">
                <BarChart3 className="h-4 w-4 text-bull" />
              </span>
              <div className="min-w-0">
                <span className="text-[10px] uppercase tracking-wider text-muted">
                  Analysis
                </span>
                <p className="mt-0.5 text-xs leading-relaxed text-text/90">
                  {s.ai_explanation || s.explanation}
                </p>
              </div>
            </div>

            {/* footer actions */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowFull((v) => !v)}
                className="flex items-center gap-1 text-xs text-muted transition-colors hover:text-gold"
              >
                {showFull ? "Hide details" : "Conditions & evidence"}
                <ChevronRight
                  className={`h-3.5 w-3.5 transition-transform ${showFull ? "rotate-90" : ""}`}
                />
              </button>
              <Link
                href="/signals"
                className={`flex items-center gap-1.5 rounded-lg border ${toneBorder} px-3.5 py-2 text-xs font-medium ${toneText} transition-colors hover:bg-panel-2`}
              >
                View Full Analysis
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {showFull && analysis && (
              <div className="max-h-[420px] overflow-y-auto">
                <SignalCard analysis={analysis} compact />
              </div>
            )}
          </div>
        )}
      </div>

      {analyzing && s && (
        <div className="border-t border-border bg-panel-2/50 px-4 py-1.5 text-[11px] text-muted">
          <span className="live-dot mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-bull align-middle" />
          Refreshing analysis…
        </div>
      )}
    </section>
  );
}

function Row({
  label,
  value,
  tone = "text-text",
  suffix,
}: {
  label: string;
  value: string;
  tone?: string;
  suffix?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline">
      <span className="text-muted">{label}:</span>
      <span className={`ml-2 font-mono font-medium ${tone}`}>{value}</span>
      {suffix}
    </div>
  );
}
