"use client";

import type { AnalyzeResponse } from "@/lib/api";
import { directionBadge, fmtAge, fmtPrice } from "@/lib/format";

type Analysis = AnalyzeResponse;

export default function SignalCard({
  analysis,
  compact = false,
}: {
  analysis: Analysis;
  compact?: boolean;
}) {
  const s = analysis.signal;
  const ctx = (s.context ?? {}) as {
    trend?: string;
    rsi_14?: number;
    quote?: { last?: number; spread_pct?: number; source?: string } | null;
  };
  const rawCtx = (s.context ?? {}) as Record<string, unknown>;
  const scalarEvidence = Object.entries(rawCtx).filter(
    ([, v]) =>
      typeof v === "string" || typeof v === "number" || typeof v === "boolean"
  );
  const listEvidence = Object.entries(rawCtx).filter(
    ([, v]) => Array.isArray(v) && v.length > 0
  );

  return (
    <div className="animate-fade-in rounded-lg border border-border bg-panel">
      {/* direction header */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <span
          className={`rounded border px-2.5 py-1 text-sm font-semibold tracking-wide ${directionBadge(s.direction)}`}
        >
          {s.direction}
        </span>
        <span className="text-sm font-medium">{s.instrument}</span>
        <span className="text-xs text-muted">{s.market}</span>
        <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted">
          {s.strategy_name ?? s.strategy}
        </span>
        <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted">
          {s.timeframe}
        </span>
        <span className="ml-auto text-[11px] text-muted">
          {s.created_at?.replace("T", " ").replace("Z", " UTC")}
        </span>
      </div>

      {/* metrics */}
      {(s.direction === "BUY" || s.direction === "SELL") && (
        <div className="grid grid-cols-2 gap-px border-b border-border bg-border sm:grid-cols-4">
          <Metric label="Entry" value={fmtPrice(s.entry)} accent="text-gold" />
          <Metric label="Stop loss" value={fmtPrice(s.stop_loss)} accent="text-bear" />
          <Metric
            label="Risk / Reward"
            value={s.risk_reward ? `1 : ${s.risk_reward}` : "—"}
            accent="text-text"
          />
          <Metric
            label="Confidence"
            value={`${s.confidence}/100`}
            accent={s.confidence >= 70 ? "text-bull" : s.confidence >= 40 ? "text-gold" : "text-muted"}
          />
        </div>
      )}

      {/* targets */}
      {(s.direction === "BUY" || s.direction === "SELL") && s.targets.length > 0 && (
        <div className="flex flex-wrap gap-2 border-b border-border px-4 py-2.5">
          {s.targets.map((t, i) => (
            <span
              key={i}
              className="rounded border border-bull/40 bg-bull/10 px-2 py-1 text-xs text-bull"
            >
              T{i + 1}: {fmtPrice(t)}
            </span>
          ))}
          {s.last_price != null && (
            <span className="ml-auto text-xs text-muted">
              Live: {fmtPrice(s.last_price)}{" "}
              {ctx.quote?.spread_pct != null && `(spread ${ctx.quote.spread_pct.toFixed(3)}%)`}
            </span>
          )}
        </div>
      )}

      <div className="space-y-3 px-4 py-3">
        {/* explanation */}
        <div>
          <SectionTitle>Why this signal</SectionTitle>
          <p className="mt-1 text-sm leading-relaxed text-text/90">
            {s.ai_explanation || s.explanation}
          </p>
          {s.ai_explanation && s.ai_source && (
            <p className="mt-1 text-[10px] uppercase tracking-wider text-muted">
              explanation source: {s.ai_source} · rules verified deterministically
            </p>
          )}
        </div>

        {/* strategy evidence from the live chart context */}
        {(scalarEvidence.length > 0 || listEvidence.length > 0) && (
          <div>
            <SectionTitle>Strategy evidence (live chart context)</SectionTitle>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {scalarEvidence
                .filter(([k]) => k !== "quote")
                .map(([k, v]) => (
                  <span
                    key={k}
                    className="rounded border border-border bg-panel-2 px-2 py-0.5 font-mono text-[11px] text-text/90"
                    title={k}
                  >
                    <span className="text-muted">{k}: </span>
                    {typeof v === "number"
                      ? Number.isInteger(v)
                        ? v
                        : v.toFixed(Math.abs(v) < 1 ? 6 : 4)
                      : String(v)}
                  </span>
                ))}
              {listEvidence.map(([k, v]) => (
                <span
                  key={k}
                  className="rounded border border-gold/30 bg-gold/5 px-2 py-0.5 font-mono text-[11px] text-gold/90"
                  title={(v as unknown[]).map((x) => JSON.stringify(x)).join("\n")}
                >
                  {k}: {(v as unknown[]).length} found
                </span>
              ))}
            </div>
          </div>
        )}

        {/* conditions */}
        {(s.conditions_met.length > 0 || s.conditions_failed.length > 0) && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <SectionTitle>Conditions satisfied</SectionTitle>
              <ul className="mt-1 space-y-1">
                {s.conditions_met.length === 0 && (
                  <li className="text-xs text-muted">none</li>
                )}
                {s.conditions_met.map((c, i) => (
                  <li key={i} className="flex gap-1.5 text-xs text-bull">
                    <span>✓</span>
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <SectionTitle>Conditions failed</SectionTitle>
              <ul className="mt-1 space-y-1">
                {s.conditions_failed.length === 0 && (
                  <li className="text-xs text-muted">none</li>
                )}
                {s.conditions_failed.map((c, i) => (
                  <li key={i} className="flex gap-1.5 text-xs text-bear">
                    <span>✗</span>
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* invalidation */}
        <div className="rounded border border-bear/30 bg-bear/5 px-3 py-2">
          <span className="text-[10px] uppercase tracking-wider text-bear">
            Invalidation
          </span>
          <p className="mt-0.5 text-xs text-text/80">{s.invalidation}</p>
        </div>

        {/* multi-timeframe */}
        {!compact && analysis.timeframe_analysis.length > 0 && (
          <div>
            <SectionTitle>Multi-timeframe analysis</SectionTitle>
            <div className="mt-1.5 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider text-muted">
                    <th className="py-1 pr-3">Timeframe</th>
                    <th className="py-1 pr-3">Trend</th>
                    <th className="py-1 pr-3">Bias</th>
                    <th className="py-1">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.timeframe_analysis.map((t) => (
                    <tr key={t.timeframe} className="border-t border-border/60">
                      <td className="py-1.5 pr-3 font-medium">{t.timeframe}</td>
                      <td className="py-1.5 pr-3">
                        <span
                          className={
                            t.trend === "bullish"
                              ? "text-bull"
                              : t.trend === "bearish"
                                ? "text-bear"
                                : "text-muted"
                          }
                        >
                          {t.trend}
                        </span>
                      </td>
                      <td className="py-1.5 pr-3 uppercase text-muted">{t.bias}</td>
                      <td className="py-1.5 text-muted">
                        {t.notes.length ? t.notes.join(" · ") : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* conflicts */}
        {analysis.conflicts.length > 0 && (
          <div className="rounded border border-gold/40 bg-gold/5 px-3 py-2">
            <span className="text-[10px] uppercase tracking-wider text-gold">
              Timeframe conflicts
            </span>
            <ul className="mt-1 space-y-1">
              {analysis.conflicts.map((c, i) => (
                <li key={i} className="text-xs text-gold/90">
                  {c}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* freshness footer */}
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-2 text-[10px] text-muted">
          <span>data age: {fmtAge(analysis.data_freshness_ms)}</span>
          <span>
            market:{" "}
            {analysis.market_status
              ? `${analysis.market_status.description}${
                  analysis.market_status.open ? "" : " (closed)"
                }`
              : s.market}
          </span>
          <span>trend: {ctx.trend ?? "—"}</span>
          {ctx.rsi_14 != null && <span>RSI14: {ctx.rsi_14.toFixed(1)}</span>}
          {analysis.data_freshness_ms > 60_000 && (
            <span className="text-bear">WARNING: stale — signal should not be trusted</span>
          )}
        </div>
      </div>
    </div>
  );
}

function Metric({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="bg-panel px-4 py-3">
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className={`mt-0.5 font-mono text-sm ${accent ?? "text-text"}`}>{value}</div>
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[10px] uppercase tracking-wider text-muted">{children}</span>
  );
}
