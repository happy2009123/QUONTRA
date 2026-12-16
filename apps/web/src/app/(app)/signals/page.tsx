"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Activity, Bell, Plus, Radio, Search, Sparkles, Square, Trash2 } from "lucide-react";
import SignalCard from "@/components/SignalCard";
import { useToast } from "@/components/Toast";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  SkeletonRows,
  StatusDot,
  inputCls,
} from "@/components/ui";
import {
  createAlert,
  deleteAlert,
  fetchAlerts,
  fetchSignals,
  runAnalysis,
  stopMonitor,
  fetchMonitors,
  updateSignalStatus,
  type Alert,
  type AlertCondition,
  type AnalyzeResponse,
} from "@/lib/api";
import type { Signal } from "@/lib/types";
import { directionBadge, fmtPrice, fmtTime } from "@/lib/format";

type Tab = "monitor" | "history" | "alerts";

type ThresholdKind = "level" | "percent" | "rsi" | "multiple" | "none";

const ALERT_CONDITIONS: {
  value: AlertCondition;
  label: string;
  kind: ThresholdKind;
  thresholdLabel: string;
  placeholder: string;
  period?: number;
}[] = [
  { value: "above", label: "Price above", kind: "level", thresholdLabel: "Trigger price", placeholder: "100000" },
  { value: "below", label: "Price below", kind: "level", thresholdLabel: "Trigger price", placeholder: "100000" },
  { value: "crosses_above", label: "Crosses above level", kind: "level", thresholdLabel: "Level", placeholder: "100000" },
  { value: "crosses_below", label: "Crosses below level", kind: "level", thresholdLabel: "Level", placeholder: "100000" },
  { value: "pct_change_up", label: "24h change up", kind: "percent", thresholdLabel: "Change %", placeholder: "5" },
  { value: "pct_change_down", label: "24h change down", kind: "percent", thresholdLabel: "Change %", placeholder: "5" },
  { value: "rsi_above", label: "RSI above", kind: "rsi", thresholdLabel: "RSI level", placeholder: "70", period: 14 },
  { value: "rsi_below", label: "RSI below", kind: "rsi", thresholdLabel: "RSI level", placeholder: "30", period: 14 },
  { value: "macd_bullish", label: "MACD crosses up", kind: "none", thresholdLabel: "", placeholder: "" },
  { value: "macd_bearish", label: "MACD crosses down", kind: "none", thresholdLabel: "", placeholder: "" },
  { value: "sma_cross_above", label: "Crosses above SMA", kind: "none", thresholdLabel: "", placeholder: "", period: 50 },
  { value: "sma_cross_below", label: "Crosses below SMA", kind: "none", thresholdLabel: "", placeholder: "", period: 50 },
  { value: "volume_spike", label: "Volume spike", kind: "multiple", thresholdLabel: "× average volume", placeholder: "3", period: 20 },
];

const specFor = (condition: string) =>
  ALERT_CONDITIONS.find((c) => c.value === condition) ?? ALERT_CONDITIONS[0];

const alertTone = (condition: string): "bull" | "bear" =>
  condition.includes("above") || condition.includes("_up") || condition === "macd_bullish"
    ? "bull"
    : "bear";

const alertThresholdText = (kind: ThresholdKind, price: number): string => {
  if (kind === "level") return fmtPrice(price);
  if (kind === "percent") return `${price}%`;
  if (kind === "multiple") return `×${price}`;
  return `${price}`;
};

export default function SignalsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("monitor");
  const [signals, setSignals] = useState<Signal[]>([]);
  const [monitors, setMonitors] = useState<Record<string, unknown>[]>([]);
  const [selected, setSelected] = useState<Signal | null>(null);
  const [detail, setDetail] = useState<AnalyzeResponse | null>(null);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reRunning, setReRunning] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // price alerts tab
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [alertsLoaded, setAlertsLoaded] = useState(false);
  const [alertBusy, setAlertBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [af, setAf] = useState({
    market: "crypto",
    symbol: "BTC",
    condition: "above" as AlertCondition,
    price: "",
    note: "",
    period: "14",
    cooldown: "60",
  });

  const load = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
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
    load(true);
    const t = setInterval(() => load(false), 20_000);
    return () => clearInterval(t);
  }, [load]);

  const filtered = signals.filter(
    (s) =>
      !filter ||
      (s.symbol ?? s.instrument).toLowerCase().includes(filter.toLowerCase()) ||
      (s.strategy_name ?? s.strategy).toLowerCase().includes(filter.toLowerCase()) ||
      s.direction.toLowerCase() === filter.toLowerCase()
  );

  const handleStop = async (key: string) => {
    setBusyKey(key);
    try {
      await stopMonitor(key);
      toast.success("Monitor stopped");
      await load(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to stop monitor";
      setError(msg);
      toast.error(msg);
    } finally {
      setBusyKey(null);
    }
  };

  const handleStatus = async (st: string) => {
    if (!selected) return;
    try {
      await updateSignalStatus(selected.id, st);
      setSelected({ ...selected, status: st as Signal["status"] });
      toast.success(`Signal marked ${st}`);
      load(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to update status";
      setError(msg);
      toast.error(msg);
    }
  };

  const handleReRun = async () => {
    if (!selected) return;
    setReRunning(true);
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
      toast.success("Live analysis complete");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Re-analysis failed";
      setError(msg);
      toast.error(msg);
    } finally {
      setReRunning(false);
    }
  };

  const loadAlerts = useCallback(async () => {
    try {
      const r = await fetchAlerts();
      setAlerts(r.alerts);
      setAlertsLoaded(true);
    } catch {
      /* keep whatever we already have; retry on next tick */
    }
  }, []);

  useEffect(() => {
    if (tab !== "alerts") return;
    void loadAlerts();
    const t = window.setInterval(() => void loadAlerts(), 15_000);
    return () => window.clearInterval(t);
  }, [tab, loadAlerts]);

  const handleCreateAlert = async () => {
    const spec = specFor(af.condition);
    const needsPrice = spec.kind !== "none";
    const price = Number(af.price);
    if (!af.symbol.trim()) {
      toast.error("Enter a symbol");
      return;
    }
    if (needsPrice && (!Number.isFinite(price) || price <= 0)) {
      toast.error(`Enter a positive value for ${spec.thresholdLabel.toLowerCase()}`);
      return;
    }
    const period = spec.period
      ? Math.max(2, Number(af.period) || spec.period)
      : undefined;
    setAlertBusy(true);
    try {
      await createAlert({
        market: af.market,
        symbol: af.symbol.trim().toUpperCase(),
        condition: af.condition,
        ...(needsPrice ? { price } : {}),
        note: af.note.trim() || undefined,
        ...(period ? { params: { period } } : {}),
        cooldown_minutes: Number(af.cooldown) || 60,
      });
      toast.success("Alert armed — you'll be notified when it triggers");
      setShowCreate(false);
      setAf((p) => ({ ...p, price: "", note: "" }));
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        void Notification.requestPermission();
      }
      await loadAlerts();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to create alert");
    } finally {
      setAlertBusy(false);
    }
  };

  const handleDeleteAlert = async (id: string) => {
    setAlertBusy(true);
    try {
      await deleteAlert(id);
      setAlerts((prev) => prev.filter((a) => a.id !== id));
      toast.success("Alert removed");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to delete alert");
    } finally {
      setAlertBusy(false);
    }
  };

  return (
    <div className="space-y-4 p-4 md:p-6">
<PageHeader
        eyebrow="Terminal"
        title="Signals"
        description="Continuous monitoring · recalculation on fresh data · deduplicated records"
        actions={
          <div className="flex rounded-lg border border-border bg-panel p-1">
            {(["monitor", "history", "alerts"] as Tab[]).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  tab === t
                    ? "bg-gold text-black shadow-[0_1px_3px_rgba(0,0,0,0.4)]"
                    : "text-muted hover:text-text"
                }`}
              >
                {t === "monitor"
                  ? "Live monitors"
                  : t === "history"
                    ? "History"
                    : "Alerts"}
              </button>
            ))}
          </div>
        }
      />

      {error && (
        <div className="rounded-lg border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
          {error}
        </div>
      )}

      {tab === "monitor" && (
        <div className="space-y-3">
          {loading && monitors.length === 0 && <SkeletonRows rows={3} />}
          {!loading && monitors.length === 0 && (
            <Card>
              <EmptyState
                icon={<Radio className="h-4 w-4" />}
                title="No active monitors"
                description="Open the chart terminal and press “Start live monitoring” to watch a strategy continuously."
                action={
                  <Link href="/chart">
                    <Button variant="gold" size="sm">
                      Open chart terminal
                    </Button>
                  </Link>
                }
              />
            </Card>
          )}
          {monitors.map((m) => (
            <div
              key={String(m.key)}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-panel px-4 py-3"
            >
              <span className="live-dot h-2 w-2 rounded-full bg-bull" />
              <span className="text-sm font-medium">{String(m.symbol)}</span>
              <Badge>{String(m.strategy)}</Badge>
              <Badge>{String(m.timeframe)}</Badge>
              <span className="text-xs text-muted">
                last signal:{" "}
                <span className={m.last_direction === "BUY" ? "text-bull" : m.last_direction === "SELL" ? "text-bear" : ""}>
                  {m.last_direction ? String(m.last_direction) : "none"}
                </span>
              </span>
              {m.last_error ? (
                <span className="text-xs text-bear">data: {String(m.last_error)}</span>
              ) : null}
              <Button
                variant="danger"
                size="sm"
                className="ml-auto"
                disabled={busyKey === String(m.key)}
                onClick={() => handleStop(String(m.key))}
              >
                <Square className="h-3 w-3" />
                {busyKey === String(m.key) ? "Stopping…" : "Stop"}
              </Button>
            </div>
          ))}
        </div>
      )}

      {tab === "history" && (
        <div className="grid gap-4 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter: symbol, strategy or direction…"
                className="w-full rounded-lg border border-border bg-panel py-2 pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-muted/70 focus:border-gold/70"
              />
            </div>
            <div className="max-h-[70vh] space-y-2 overflow-y-auto pr-1">
              {loading && signals.length === 0 && <SkeletonRows rows={6} />}
              {filtered.length === 0 && !loading && (
                <Card>
                  <EmptyState
                    icon={<Activity className="h-4 w-4" />}
                    title="No signals match"
                    description="Run an analysis from the chart terminal to generate one."
                  />
                </Card>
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
                      ? "border-gold/60 bg-panel-2 shadow-[0_0_0_1px_rgba(212,175,55,0.15)]"
                      : "border-border bg-panel hover:border-gold/30"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${directionBadge(s.direction)}`}
                    >
                      {s.direction}
                    </span>
                    <span className="text-sm font-medium">{s.symbol}</span>
                    <span className="ml-auto font-mono text-[10px] text-muted">
                      {fmtTime(s.created_at)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                    <span>{s.strategy_name}</span>
                    <span>·</span>
                    <span className="font-mono">{s.timeframe}</span>
                    <span>·</span>
                    <span>conf {s.confidence}</span>
                    {s.entry != null && (
                      <>
                        <span>·</span>
                        <span className="font-mono">{fmtPrice(s.entry)}</span>
                      </>
                    )}
                    <span
                      className={`ml-auto ${
                        s.status === "active"
                          ? "text-bull"
                          : s.status === "invalidated"
                            ? "text-bear"
                            : "text-muted"
                      }`}
                    >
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
                  <Button variant="gold" size="sm" disabled={reRunning} onClick={handleReRun}>
                    <Sparkles className="h-3.5 w-3.5" />
                    {reRunning ? "Re-analyzing…" : "Re-run live analysis"}
                  </Button>
                  {["active", "triggered", "invalidated", "expired"].map((st) => (
                    <Button
                      key={st}
                      size="sm"
                      variant={selected.status === st ? "gold" : "ghost"}
                      onClick={() => handleStatus(st)}
                    >
                      mark {st}
                    </Button>
                  ))}
                </div>

                {detail ? (
                  <SignalCard analysis={detail} />
                ) : (
                  <Card title="Recorded signal">
                    <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                      <Field label="Direction" value={selected.direction} />
                      <Field label="Entry" value={fmtPrice(selected.entry)} />
                      <Field label="Stop loss" value={fmtPrice(selected.stop_loss)} />
                      <Field
                        label="R:R"
                        value={selected.risk_reward ? `1:${selected.risk_reward}` : "—"}
                      />
                      <Field label="Confidence" value={`${selected.confidence}/100`} />
                      <Field label="Status" value={selected.status} />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {selected.targets.map((t, i) => (
                        <span
                          key={i}
                          className="rounded-md border border-bull/40 bg-bull/10 px-2 py-1 font-mono text-xs text-bull"
                        >
                          T{i + 1}: {fmtPrice(t)}
                        </span>
                      ))}
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-text/90">
                      {selected.explanation}
                    </p>
                    <p className="mt-2 text-xs text-bear">
                      Invalidation: {selected.invalidation}
                    </p>
                    <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted">
                      <StatusDot tone="muted" />
                      Press a button above to re-run live analysis for this setup.
                    </p>
                  </Card>
                )}
              </div>
            ) : (
              <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-border bg-panel px-4 text-center text-sm text-muted">
                Select a signal to inspect its recorded conditions
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "alerts" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="gold" size="sm" onClick={() => setShowCreate((v) => !v)}>
              <Plus className="h-3.5 w-3.5" />
              {showCreate ? "Close" : "New alert"}
            </Button>
            <span className="text-[11px] text-muted">
              13 conditions · evaluated every 30s · re-arms after cooldown ·
              delivered in-app + browser notification
            </span>
          </div>

          {showCreate && (
            <Card title="Arm a price alert">
              <div className="grid gap-3 sm:grid-cols-5">
                <label className="block">
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                    Market
                  </div>
                  <select
                    value={af.market}
                    onChange={(e) => setAf((p) => ({ ...p, market: e.target.value }))}
                    className={`${inputCls} w-full`}
                  >
                    <option value="crypto">Crypto</option>
                    <option value="india">India</option>
                    <option value="forex">Forex</option>
                    <option value="indices">World Indices</option>
                  </select>
                </label>
                <label className="block">
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                    Symbol
                  </div>
                  <input
                    value={af.symbol}
                    onChange={(e) => setAf((p) => ({ ...p, symbol: e.target.value }))}
                    placeholder="BTC"
                    className={`${inputCls} w-full`}
                  />
                </label>
                <label className="block">
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                    Condition
                  </div>
                  <select
                    value={af.condition}
                    onChange={(e) => {
                      const v = e.target.value as AlertCondition;
                      const spec = specFor(v);
                      setAf((p) => ({
                        ...p,
                        condition: v,
                        price: "",
                        period: spec.period ? String(spec.period) : p.period,
                      }));
                    }}
                    className={`${inputCls} w-full`}
                  >
                    {ALERT_CONDITIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                {specFor(af.condition).kind !== "none" && (
                  <label className="block">
                    <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                      {specFor(af.condition).thresholdLabel}
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={af.price}
                      onChange={(e) => setAf((p) => ({ ...p, price: e.target.value }))}
                      placeholder={specFor(af.condition).placeholder}
                      className={`${inputCls} w-full font-mono`}
                    />
                  </label>
                )}
                <label className="block">
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                    Note
                  </div>
                  <input
                    value={af.note}
                    onChange={(e) => setAf((p) => ({ ...p, note: e.target.value }))}
                    placeholder="breakout level"
                    className={`${inputCls} w-full`}
                  />
                </label>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-5">
                {specFor(af.condition).period !== undefined && (
                  <label className="block">
                    <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                      Period
                    </div>
                    <input
                      type="number"
                      min="2"
                      step="1"
                      value={af.period}
                      onChange={(e) => setAf((p) => ({ ...p, period: e.target.value }))}
                      className={`${inputCls} w-full font-mono`}
                    />
                  </label>
                )}
                <label className="block">
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                    Cooldown
                  </div>
                  <select
                    value={af.cooldown}
                    onChange={(e) => setAf((p) => ({ ...p, cooldown: e.target.value }))}
                    className={`${inputCls} w-full`}
                  >
                    <option value="15">15 min</option>
                    <option value="30">30 min</option>
                    <option value="60">1 hour</option>
                    <option value="360">6 hours</option>
                    <option value="1440">24 hours</option>
                  </select>
                </label>
              </div>
              <div className="mt-3 flex gap-2">
                <Button variant="gold" size="sm" disabled={alertBusy} onClick={() => void handleCreateAlert()}>
                  {alertBusy ? "Arming…" : "Arm alert"}
                </Button>
              </div>
            </Card>
          )}

          {!alertsLoaded && <SkeletonRows rows={3} />}
          {alertsLoaded && alerts.length === 0 && (
            <Card>
              <EmptyState
                icon={<Bell className="h-4 w-4" />}
                title="No price alerts yet"
                description="Arm an alert and QUONTRA watches the price for you — 24/7, even when the tab is closed."
              />
            </Card>
          )}
          {alerts.length > 0 && (
            <div className="space-y-2">
              {alerts.map((a) => {
                const triggered = a.status === "triggered";
                const spec = specFor(a.condition);
                const firedValue =
                  a.triggered_price == null
                    ? null
                    : spec.kind === "level" || (spec.kind === "none" && a.condition.startsWith("sma"))
                      ? fmtPrice(a.triggered_price)
                      : spec.kind === "percent"
                        ? `${a.triggered_price}%`
                        : spec.kind === "multiple"
                          ? `${a.triggered_price}× avg`
                          : `${a.triggered_price}`;
                return (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-panel px-4 py-3"
                  >
                    <StatusDot tone={triggered ? "muted" : "bull"} />
                    <span className="text-sm font-medium">
                      {a.symbol}
                      <span className="ml-1.5 text-[11px] text-muted">{a.market}</span>
                    </span>
                    <Badge tone={alertTone(a.condition)}>
                      {spec.label}
                      {spec.kind !== "none" ? ` ${alertThresholdText(spec.kind, a.price)}` : ""}
                    </Badge>
                    {triggered ? (
                      <span className="font-mono text-[11px] text-muted">
                        fired @ {firedValue ?? "—"} · {fmtTime(a.triggered_at)}
                        {typeof a.fire_count === "number" && a.fire_count > 1
                          ? ` · ×${a.fire_count}`
                          : ""}
                      </span>
                    ) : (
                      <span className="text-[11px] text-bull">armed</span>
                    )}
                    {a.note && <span className="truncate text-[11px] text-muted">{a.note}</span>}
                    <span className="ml-auto flex items-center gap-2">
                      <span className="font-mono text-[10px] text-muted">{fmtTime(a.created_at)}</span>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={alertBusy}
                        onClick={() => void handleDeleteAlert(a.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div>
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-0.5 font-mono">{value ?? "—"}</div>
    </div>
  );
}
