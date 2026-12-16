"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ClipboardCopy,
  Plug,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useToast } from "@/components/Toast";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  StatusDot,
  inputCls,
} from "@/components/ui";
import {
  analyzeMt5,
  cancelMt5Signal,
  fetchMt5Instruments,
  fetchMt5Performance,
  fetchMt5Signals,
  fetchMt5Status,
  markMt5Executed,
  recordMt5Result,
  type Mt5Instrument,
  type Mt5Performance,
  type Mt5Signal,
  type Mt5Status,
} from "@/lib/api";
import { fmtPct, fmtPrice } from "@/lib/format";

const MT5_TFS = ["1m", "5m", "15m", "30m", "1h", "4h", "1D", "1W"];

function dirTone(d: string): "bull" | "bear" | "gold" {
  return d === "BUY" ? "bull" : d === "SELL" ? "bear" : "gold";
}

function statusTone(s: string): "bull" | "bear" | "gold" | "muted" {
  if (s === "active") return "gold";
  if (s === "executed") return "bull";
  if (s === "closed") return "bull";
  if (s === "invalidated" || s === "cancelled") return "bear";
  return "muted";
}

function countdown(expiresAt: number): string {
  const left = expiresAt - Math.floor(Date.now() / 1000);
  if (left <= 0) return "expired";
  const m = Math.floor(left / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m}m left`;
}

export default function Mt5Page() {
  const toast = useToast();
  const [status, setStatus] = useState<Mt5Status | null>(null);
  const [instruments, setInstruments] = useState<Mt5Instrument[]>([]);
  const [symbol, setSymbol] = useState("");
  const [instFilter, setInstFilter] = useState("");
  const [timeframe, setTimeframe] = useState("1h");
  const [signal, setSignal] = useState<Mt5Signal | null>(null);
  const [signals, setSignals] = useState<Mt5Signal[]>([]);
  const [perf, setPerf] = useState<Mt5Performance | null>(null);
  const [busy, setBusy] = useState(false);
  const [execEntry, setExecEntry] = useState("");
  const [resultEntry, setResultEntry] = useState("");
  const [resultExit, setResultExit] = useState("");

  const refreshStatus = useCallback(async () => {
    try {
      const s = await fetchMt5Status();
      setStatus(s);
      return s;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Status check failed");
      return null;
    }
  }, [toast]);

  const refreshSignals = useCallback(async () => {
    try {
      const r = await fetchMt5Signals();
      setSignals(r.signals);
    } catch {
      // history is best-effort
    }
  }, []);

  const refreshPerf = useCallback(async () => {
    try {
      setPerf(await fetchMt5Performance());
    } catch {
      // best-effort
    }
  }, []);

  useEffect(() => {
    void refreshStatus().then((s) => {
      if (s?.available) {
        fetchMt5Instruments()
          .then((r) => {
            setInstruments(r.instruments);
            const first =
              r.instruments.find((i) => i.visible)?.symbol ?? r.instruments[0]?.symbol;
            if (first) setSymbol((cur) => cur || first);
          })
          .catch(() => {
            /* picker stays empty */
          });
      }
    });
    void refreshSignals();
    void refreshPerf();
  }, [refreshStatus, refreshSignals, refreshPerf]);

  const visibleInstruments = useMemo(() => {
    const f = instFilter.trim().toLowerCase();
    const list = instruments.filter(
      (i) => !f || i.symbol.toLowerCase().includes(f) || i.display.toLowerCase().includes(f)
    );
    return [...list].sort((a, b) => Number(b.visible) - Number(a.visible)) .slice(0, 300);
  }, [instruments, instFilter]);

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied`);
    } catch {
      toast.error("Clipboard unavailable in this browser");
    }
  };

  const run = async () => {
    if (!symbol) {
      toast.error("Select an instrument");
      return;
    }
    setBusy(true);
    try {
      const sig = await analyzeMt5(symbol, timeframe);
      setSignal(sig);
      if (sig.duplicate) toast.success("Same signal already active - showing the existing one");
      else toast.success(`Signal: ${sig.direction} (confidence ${sig.confidence})`);
      const mid = sig.entry_zone
        ? ((sig.entry_zone[0] + sig.entry_zone[1]) / 2).toFixed(6)
        : "";
      setExecEntry(mid);
      setResultEntry(mid);
      setResultExit("");
      await refreshSignals();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Analysis failed");
    } finally {
      setBusy(false);
    }
  };

  const markExecuted = async (s: Mt5Signal) => {
    try {
      await markMt5Executed(s.id, execEntry ? Number(execEntry) : undefined);
      toast.success("Marked as manually executed");
      await refreshSignals();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    }
  };

  const recordResult = async (s: Mt5Signal) => {
    if (!resultEntry || !resultExit) {
      toast.error("Enter both your entry and exit price");
      return;
    }
    try {
      const t = await recordMt5Result(s.id, Number(resultEntry), Number(resultExit));
      toast.success(`Result recorded: ${t.pnl_pct >= 0 ? "+" : ""}${t.pnl_pct}%`);
      await Promise.all([refreshSignals(), refreshPerf()]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    }
  };

  const cancelSignal = async (s: Mt5Signal) => {
    try {
      await cancelMt5Signal(s.id);
      toast.success("Signal cancelled");
      await refreshSignals();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    }
  };

  const connected = status?.connected ?? false;
  const available = status?.available ?? false;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        eyebrow="Integration"
        title="MetaTrader 5"
        description="Broker-fed signals with complete trade setups · you execute every trade manually in your own terminal · QUONTRA never places orders"
        actions={
          <Button variant="ghost" size="sm" onClick={() => void refreshStatus()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Check connection
          </Button>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card
          title="Terminal connection"
          actions={
            <Badge tone={connected ? "bull" : available ? "gold" : "muted"}>
              {connected ? "connected" : available ? "not connected" : "unavailable"}
            </Badge>
          }
        >
          {status === null ? (
            <p className="text-xs text-muted">Checking…</p>
          ) : !status.available ? (
            <p className="text-xs leading-relaxed text-muted">{status.hint}</p>
          ) : (
            <div className="space-y-1.5 text-xs text-muted">
              <div className="flex items-center gap-2">
                <StatusDot tone={connected ? "bull" : "bear"} />
                {status.terminal?.name ?? "terminal"} · build {status.terminal?.build ?? "?"}
              </div>
              <div>{status.terminal?.company ?? "unknown broker"}</div>
              <div className="font-mono">
                account {status.account?.login_masked ?? "?"} · {status.account?.server ?? "?"} ·{" "}
                {status.account?.currency ?? ""}
              </div>
              {status.last_error && (
                <div className="text-bear">last error: {String(status.last_error).slice(0, 120)}</div>
              )}
            </div>
          )}
          <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
            <ShieldCheck className="h-3 w-3 text-gold" />
            Read-only bridge · broker passwords are never stored
          </p>
        </Card>

        <Card className="lg:col-span-2" title="Generate a signal">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={instFilter}
              onChange={(e) => setInstFilter(e.target.value)}
              placeholder="Filter instruments…"
              className={`${inputCls} w-44`}
            />
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className={`${inputCls} w-52 font-mono`}
            >
              {visibleInstruments.length === 0 && <option value="">no instruments</option>}
              {visibleInstruments.map((i) => (
                <option key={i.symbol} value={i.symbol}>
                  {i.symbol} {i.visible ? "" : "·"}
                </option>
              ))}
            </select>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value)}
              className={`${inputCls} w-20 font-mono`}
            >
              {MT5_TFS.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
            <Button variant="gold" disabled={busy || !available} onClick={() => void run()}>
              <Activity className="h-3.5 w-3.5" />
              {busy ? "Analyzing…" : "Analyze"}
            </Button>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            Uses the broker&apos;s own candles (validated, deduped, freshness-checked) - never
            Hyperliquid prices - then runs QUONTRA&apos;s deterministic strategies, structure
            and risk checks.
          </p>
        </Card>
      </div>

      {signal && (
        <Card
          title={`Signal · ${signal.instrument} ${signal.timeframe}`}
          actions={
            <span className="flex items-center gap-1.5">
              <Badge tone={dirTone(signal.direction)}>{signal.direction}</Badge>
              <Badge tone="muted">{signal.regime}</Badge>
              <Badge tone={statusTone(signal.status)}>{signal.status}</Badge>
            </span>
          }
        >
          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
              <span>Confidence (heuristic, not a win probability)</span>
              <span className="font-mono text-text">{signal.confidence}/100</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-panel-2">
              <div
                className={`h-full rounded-full ${signal.direction === "SELL" ? "bg-bear" : signal.direction === "BUY" ? "bg-bull" : "bg-gold"}`}
                style={{ width: `${signal.confidence}%` }}
              />
            </div>
            <p className="mt-1 text-[10px] leading-relaxed text-muted/70">
              {signal.confidence_method}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ["Entry zone", signal.entry_zone ? `${fmtPrice(signal.entry_zone[0])} – ${fmtPrice(signal.entry_zone[1])}` : "—"],
              ["Stop loss", signal.stop_loss ? fmtPrice(signal.stop_loss) : "—"],
              ["Take profit", signal.take_profit.length ? signal.take_profit.map(fmtPrice).join(" · ") : "—"],
              ["R:R", signal.risk_reward ? String(signal.risk_reward) : "—"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-border bg-panel-2/50 px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
                <div className="mt-0.5 font-mono text-xs">{value}</div>
              </div>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => void copy("Symbol", signal.instrument)}>
              <ClipboardCopy className="h-3 w-3" /> Symbol
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void copy("Direction", signal.direction)}>
              <ClipboardCopy className="h-3 w-3" /> Direction
            </Button>
            {signal.entry_zone && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void copy(
                    "Entry",
                    String(((signal.entry_zone![0] + signal.entry_zone![1]) / 2).toFixed(6))
                  )
                }
              >
                <ClipboardCopy className="h-3 w-3" /> Entry
              </Button>
            )}
            {signal.stop_loss && (
              <Button size="sm" variant="ghost" onClick={() => void copy("Stop loss", String(signal.stop_loss))}>
                <ClipboardCopy className="h-3 w-3" /> SL
              </Button>
            )}
            {signal.take_profit[0] && (
              <Button size="sm" variant="ghost" onClick={() => void copy("Take profit", String(signal.take_profit[0]))}>
                <ClipboardCopy className="h-3 w-3" /> TP1
              </Button>
            )}
            <span className="ml-auto flex items-center gap-2 text-[11px] text-muted">
              {signal.status === "active" && countdown(signal.expires_at)}
              {signal.data_quality &&
                Object.entries(signal.data_quality).map(([tf, q]) => (
                  <Badge key={tf} tone={q.fresh ? "muted" : "bear"}>
                    {tf} {q.fresh ? "fresh" : "stale"}
                  </Badge>
                ))}
            </span>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-muted">{signal.reasoning}</p>

          {signal.evidence.length > 0 && (
            <ul className="mt-2 space-y-1">
              {signal.evidence.map((e, i) => (
                <li key={i} className="flex items-start gap-2 text-xs text-muted">
                  <StatusDot tone={e.source.startsWith("candles") ? "gold" : "muted"} />
                  <span>
                    {e.claim}
                    <span className="ml-1.5 font-mono text-[10px] text-muted/70">{e.source}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}

          {signal.invalidation.length > 0 && (
            <div className="mt-2">
              <div className="text-[10px] uppercase tracking-wider text-muted">
                Invalidated if
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted">
                {signal.invalidation.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          )}

          {signal.status === "active" && signal.direction !== "HOLD" && (
            <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-3">
              <label className="block">
                <div className="mb-1 text-[10px] uppercase tracking-wider text-muted">
                  Your entry price
                </div>
                <input
                  value={execEntry}
                  onChange={(e) => setExecEntry(e.target.value)}
                  className={`${inputCls} w-32 font-mono`}
                  placeholder="fill price"
                />
              </label>
              <Button size="sm" variant="gold" onClick={() => void markExecuted(signal)}>
                <CheckCircle2 className="h-3.5 w-3.5" />
                Mark executed
              </Button>
              <Button size="sm" variant="danger" onClick={() => void cancelSignal(signal)}>
                <XCircle className="h-3.5 w-3.5" />
                Cancel
              </Button>
            </div>
          )}

          {["active", "executed"].includes(signal.status) && signal.direction !== "HOLD" && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="block">
                <div className="mb-1 text-[10px] uppercase tracking-wider text-muted">
                  Actual entry
                </div>
                <input
                  value={resultEntry}
                  onChange={(e) => setResultEntry(e.target.value)}
                  className={`${inputCls} w-32 font-mono`}
                />
              </label>
              <label className="block">
                <div className="mb-1 text-[10px] uppercase tracking-wider text-muted">
                  Actual exit
                </div>
                <input
                  value={resultExit}
                  onChange={(e) => setResultExit(e.target.value)}
                  className={`${inputCls} w-32 font-mono`}
                />
              </label>
              <Button size="sm" onClick={() => void recordResult(signal)}>
                Record result
              </Button>
            </div>
          )}

          <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted">
            <Plug className="h-3 w-3" />
            Open your MT5 terminal, find {signal.instrument} in Market Watch, and place the trade
            yourself - QUONTRA cannot and will not place it for you.
          </p>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2" title={`Signal history${signals.length ? ` (${signals.length})` : ""}`}>
          {signals.length === 0 ? (
            <EmptyState
              icon={<Activity className="h-4 w-4" />}
              title="No signals yet"
              description="Generated MT5 signals appear here with their lifecycle status."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider text-muted">
                    <th className="py-2 pr-4">Instrument</th>
                    <th className="py-2 pr-4">Dir</th>
                    <th className="py-2 pr-4">TF</th>
                    <th className="py-2 pr-4">Conf</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">PnL</th>
                    <th className="py-2 pr-4">When</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {signals.map((s) => (
                    <tr
                      key={s.id}
                      className="cursor-pointer border-t border-border/60 hover:bg-panel-2/50"
                      onClick={() => setSignal(s)}
                    >
                      <td className="py-1.5 pr-4">{s.instrument}</td>
                      <td className="py-1.5 pr-4">
                        <Badge tone={dirTone(s.direction)}>{s.direction}</Badge>
                      </td>
                      <td className="py-1.5 pr-4">{s.timeframe}</td>
                      <td className="py-1.5 pr-4">{s.confidence}</td>
                      <td className="py-1.5 pr-4">
                        <Badge tone={statusTone(s.status)}>{s.status}</Badge>
                      </td>
                      <td className={`py-1.5 pr-4 ${(s.result_pnl_pct ?? 0) >= 0 ? "text-bull" : "text-bear"}`}>
                        {s.result_pnl_pct != null ? fmtPct(s.result_pnl_pct) : "—"}
                      </td>
                      <td className="py-1.5 pr-4 text-muted">
                        {new Date(s.created_at * 1000).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Trading performance">
          {!perf || perf.trades === 0 ? (
            <p className="text-xs leading-relaxed text-muted">
              Record results for your manual trades and performance appears here - measured
              from your actual fills, not from the model&apos;s confidence.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {[
                ["Win rate", `${(perf.win_rate * 100).toFixed(1)}%`],
                ["Trades", String(perf.trades)],
                ["Avg PnL", fmtPct(perf.avg_pnl_pct)],
                ["Total PnL", fmtPct(perf.total_pnl_pct)],
              ].map(([l, v]) => (
                <div key={l} className="rounded-lg border border-border bg-panel-2/50 px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-muted">{l}</div>
                  <div className="mt-0.5 font-mono text-sm">{v}</div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
