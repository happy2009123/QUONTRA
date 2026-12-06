"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react";
import { Sparkline } from "./bits";
import type { Signal } from "@/lib/types";
import { fmtAge, fmtPct, fmtUsd } from "@/lib/format";

export function SignalsCard({
  signals,
  loading,
  nowMs,
}: {
  signals: Signal[];
  loading: boolean;
  /** clock captured when the signals were fetched (avoids Date.now in render) */
  nowMs: number;
}) {
  return (
    <section className="flex h-full flex-col rounded-xl border border-border bg-panel p-4">
      <header className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-text">Trading Signals</h2>
        <Link
          href="/signals"
          className="flex items-center gap-1 text-xs text-bull transition-colors hover:text-bull/80"
        >
          See All <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </header>

      <div className="flex-1 space-y-1">
        {loading && signals.length === 0 && (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-11 rounded-lg" />
            ))}
          </div>
        )}
        {!loading && signals.length === 0 && (
          <p className="py-6 text-center text-xs text-muted">
            No signals yet — run an analysis to generate one.
          </p>
        )}
        {signals.slice(0, 5).map((s) => {
          const base = (s.symbol ?? s.instrument ?? "").split(/[:/]/)[0].toUpperCase();
          const pair =
            s.market === "crypto" ? `${base}/USDT` : s.symbol ?? s.instrument;
          const buy = s.direction === "BUY";
          const sell = s.direction === "SELL";
          const ageMs = nowMs && s.created_at ? nowMs - Date.parse(s.created_at) : null;
          return (
            <div
              key={s.id}
              className="flex items-center gap-2.5 rounded-lg px-1.5 py-2 transition-colors hover:bg-panel-2/60"
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                  buy ? "bg-bull/15 text-bull" : sell ? "bg-bear/15 text-bear" : "bg-gold/15 text-gold"
                }`}
              >
                {buy ? (
                  <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.5} />
                ) : sell ? (
                  <ArrowDown className="h-3.5 w-3.5" strokeWidth={2.5} />
                ) : (
                  <span className="text-[10px] font-bold">H</span>
                )}
              </span>
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-text">
                {pair}
              </span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                  buy
                    ? "bg-bull/15 text-bull"
                    : sell
                      ? "bg-bear/15 text-bear"
                      : "bg-gold/15 text-gold"
                }`}
              >
                {s.direction}
              </span>
              <span
                className={`w-9 text-right font-mono text-[11px] font-semibold ${
                  buy ? "text-bull" : sell ? "text-bear" : "text-gold"
                }`}
              >
                {s.confidence}%
              </span>
              <span className="w-14 text-right text-[10px] text-muted">
                {ageMs != null && ageMs >= 0 ? `${fmtAge(ageMs)} ago` : "—"}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export interface CurvePoint {
  t: number;
  e: number;
}

const RANGES: { key: string; days: number }[] = [
  { key: "1D", days: 1 },
  { key: "1W", days: 7 },
  { key: "1M", days: 30 },
  { key: "3M", days: 91 },
  { key: "1Y", days: 365 },
];

export function PortfolioCard({
  equity,
  balance,
  starting,
  curve,
  loading,
}: {
  equity: number | null;
  balance: number | null;
  starting: number | null;
  curve: CurvePoint[];
  loading: boolean;
}) {
  const [range, setRange] = useState("1D");
  const totalPnl = equity != null && starting != null ? equity - starting : null;
  const totalPct =
    totalPnl != null && starting ? (totalPnl / starting) * 100 : null;

  const view = useMemo(() => {
    if (curve.length === 0) return [];
    const days = RANGES.find((r) => r.key === range)?.days ?? 1;
    // curve's last point is stamped "now" when the account loads — pure clock
    const lastT = curve[curve.length - 1].t;
    const cutoff = lastT - days * 86_400_000;
    const sliced = curve.filter((p) => p.t >= cutoff);
    return sliced.length >= 2 ? sliced : curve;
  }, [curve, range]);

  const up = (totalPnl ?? 0) >= 0;

  return (
    <section className="flex h-full flex-col rounded-xl border border-border bg-panel p-4">
      <header className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-text">Portfolio Overview</h2>
        <Link
          href="/paper"
          className="flex items-center gap-1 text-xs text-bull transition-colors hover:text-bull/80"
        >
          See All <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </header>

      {loading && equity == null ? (
        <div className="mt-3 space-y-3">
          <div className="skeleton h-8 w-36 rounded" />
          <div className="skeleton h-16 w-full rounded-lg" />
        </div>
      ) : (
        <>
          <div className="mt-2 flex items-end gap-2">
            <span className="font-mono text-2xl font-semibold tracking-tight text-text">
              {fmtUsd(equity)}
            </span>
            <span
              className={`mb-1 flex items-center text-xs font-semibold ${
                up ? "text-bull" : "text-bear"
              }`}
            >
              {up ? "▲" : "▼"} {fmtPct(totalPct ?? 0)}
            </span>
          </div>

          <div className="mt-2">
            <Sparkline
              data={view.map((p) => p.e)}
              height={56}
              color={up ? "#16c784" : "#ea3943"}
            />
          </div>

          <div className="mt-2 flex gap-1">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setRange(r.key)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  range === r.key
                    ? "bg-bull text-black"
                    : "text-muted hover:bg-panel-2 hover:text-text"
                }`}
              >
                {r.key}
              </button>
            ))}
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-muted">
                Total P&amp;L
              </div>
              <div
                className={`mt-0.5 font-mono text-sm font-semibold ${
                  up ? "text-bull" : "text-bear"
                }`}
              >
                {totalPnl != null && totalPnl >= 0 ? "+" : ""}
                {fmtUsd(totalPnl)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-muted">
                Available Balance
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-text">
                {fmtUsd(balance)}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
