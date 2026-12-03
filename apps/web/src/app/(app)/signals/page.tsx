"use client";

import { useCallback, useEffect, useState } from "react";
import SignalCard from "@/components/SignalCard";
import {
  fetchSignals,
  runAnalysis,
  stopMonitor,
  fetchMonitors,
  updateSignalStatus,
  type AnalyzeResponse,
} from "@/lib/api";
import type { Signal } from "@/lib/types";
import { directionBadge, fmtPrice, fmtTime } from "@/lib/format";

type Tab = "monitor" | "history";

export default function SignalsPage() {
  const [tab, setTab] = useState<Tab>("monitor");
  const [signals, setSignals] = useState<Signal[]>([]);
  const [monitors, setMonitors] = useState<Record<string, unknown>[]>([]);
  const [selected, setSelected] = useState<Signal | null>(null);
  const [detail, setDetail] = useState<AnalyzeResponse | null>(null);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, m] = await Promise.all([
        fetchSignals(200),
        fetchMonitors().catch(() => ({ targets: [] })),
      ]);
      setSignals(s.signals);
      setMonitors(m.targets);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);

  const filtered = signals.filter(
    (s) =>
      !filter ||
      (s.symbol ?? s.instrument).toLowerCase().includes(filter.toLowerCase()) ||
      (s.strategy_name ?? s.strategy).toLowerCase().includes(filter.toLowerCase()) ||
      s.direction.toLowerCase() === filter.toLowerCase()
  );

  return (
    <div className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Signals</h1>
          <p className="text-xs text-muted">
            Continuous monitoring · recalculation on fresh data · deduplicated records
          </p>
        </div>
        <div className="flex gap-1 rounded border border-border p-1">
          {(["monitor", "history"] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded px-3 py-1.5 text-xs ${
                tab === t ? "bg-gold text-black" : "text-muted hover:text-text"
              }`}
            >
              {t === "monitor" ? "Live monitors" : "History"}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
          {error}
        </div>
      )}

      {tab === "monitor" && (
        <div className="mt-4 space-y-3">
          {monitors.length === 0 && (
            <div className="rounded-lg border border-dashed border-border bg-panel px-4 py-8 text-center text-sm text-muted">
              No active monitors. Open the{" "}
              <a href="/chart" className="text-gold hover:underline">
                chart terminal
              </a>{" "}
              and press “Start live monitoring” to watch a strategy continuously.
            </div>
          )}
          {monitors.map((m) => (
            <div
              key={String(m.key)}
              className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-panel px-4 py-3"
            >
              <span className="live-dot h-2 w-2 rounded-full bg-bull" />
              <span className="text-sm font-medium">{String(m.symbol)}</span>
              <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted">
                {String(m.strategy)}
              </span>
              <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted">
                {String(m.timeframe)}
              </span>
              <span className="text-xs text-muted">
                last signal: {m.last_direction ? String(m.last_direction) : "none"}
              </span>
              {m.last_error ? (
                <span className="text-xs text-bear">data: {String(m.last_error)}</span>
              ) : null}
              <button
                onClick={async () => {
                  try {
                    await stopMonitor(String(m.key));
                    load();
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Failed to stop monitor");
                  }
                }}
                className="ml-auto rounded border border-bear/50 px-2.5 py-1 text-[11px] text-bear hover:bg-bear/10"
              >
                stop
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === "history" && (
        <div className="mt-4 grid gap-4 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter: symbol, strategy or direction…"
              className="mb-3 w-full rounded border border-border bg-panel px-3 py-2 text-sm outline-none focus:border-gold"
            />
            <div className="max-h-[70vh] space-y-2 overflow-y-auto pr-1">
              {loading && signals.length === 0 && (
                <div className="text-xs text-muted">Loading signals…</div>
              )}
              {filtered.length === 0 && !loading && (
                <div className="rounded-lg border border-dashed border-border bg-panel p-6 text-center text-xs text-muted">
                  No signals match — run an analysis to generate one.
                </div>
              )}
              {filtered.map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    setSelected(s);
                    setDetail(null);
                  }}
                  className={`w-full rounded-lg border px-4 py-3 text-left transition-colors ${
                    selected?.id === s.id
                      ? "border-gold/60 bg-panel-2"
                      : "border-border bg-panel hover:border-gold/30"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${directionBadge(s.direction)}`}>
                      {s.direction}
                    </span>
                    <span className="text-sm font-medium">{s.symbol}</span>
                    <span className="ml-auto text-[10px] text-muted">
                      {fmtTime(s.created_at)}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-muted">
                    <span>{s.strategy_name}</span>
                    <span>· {s.timeframe}</span>
                    <span>· conf {s.confidence}</span>
                    {s.entry != null && <span>· {fmtPrice(s.entry)}</span>}
                    <span className={`ml-auto ${s.status === "active" ? "text-bull" : ""}`}>
                      {s.status}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-3">
            {selected ? (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={async () => {
                      setDetail(null);
                      try {
                        const result = await runAnalysis({
                          market: selected.market,
                          symbol: selected.symbol ?? selected.instrument,
                          strategy: selected.strategy_key ?? selected.strategy,
                          timeframe: selected.timeframe,
                          include_mtf: true,
                        });
                        setDetail(result);
                        setError(null);
                      } catch (e) {
                        setError(e instanceof Error ? e.message : "Re-analysis failed");
                      }
                    }}
                    className="rounded bg-gold px-2.5 py-1 text-[11px] font-medium text-black hover:opacity-90"
                  >
                    re-run live analysis
                  </button>
                  {["active", "triggered", "invalidated", "expired"].map((st) => (
                    <button
                      key={st}
                      onClick={async () => {
                        try {
                          await updateSignalStatus(selected.id, st);
                          setSelected({ ...selected, status: st as Signal["status"] });
                          load();
                        } catch (e) {
                          setError(e instanceof Error ? e.message : "Failed to update status");
                        }
                      }}
                      className={`rounded border px-2.5 py-1 text-[11px] ${
                        selected.status === st
                          ? "border-gold bg-gold/10 text-gold"
                          : "border-border text-muted hover:text-text"
                      }`}
                    >
                      mark {st}
                    </button>
                  ))}
                </div>

                {detail ? (
                  <SignalCard analysis={detail} />
                ) : (
                  <div className="rounded-lg border border-border bg-panel px-4 py-6">
                    <p className="text-sm font-medium">Recorded signal</p>
                    <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                      <Field label="Direction" value={selected.direction} />
                      <Field label="Entry" value={fmtPrice(selected.entry)} />
                      <Field label="Stop loss" value={fmtPrice(selected.stop_loss)} />
                      <Field label="R:R" value={selected.risk_reward ? `1:${selected.risk_reward}` : "—"} />
                      <Field label="Confidence" value={`${selected.confidence}/100`} />
                      <Field label="Status" value={selected.status} />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {selected.targets.map((t, i) => (
                        <span key={i} className="rounded border border-bull/40 bg-bull/10 px-2 py-1 text-xs text-bull">
                          T{i + 1}: {fmtPrice(t)}
                        </span>
                      ))}
                    </div>
                    <p className="mt-3 text-sm text-text/90">{selected.explanation}</p>
                    <p className="mt-2 text-xs text-bear">Invalidation: {selected.invalidation}</p>
                    <p className="mt-3 text-[11px] text-muted">
                      Press a button above to re-run live analysis for this setup.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-border bg-panel text-sm text-muted">
                Select a signal to inspect its recorded conditions
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className="font-mono">{value ?? "—"}</div>
    </div>
  );
}
