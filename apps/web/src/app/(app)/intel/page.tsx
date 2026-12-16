"use client";

import { useCallback, useEffect, useState } from "react";
import { Brain, ChevronDown, Gauge, Play, ShieldCheck, Sparkles } from "lucide-react";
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
  analyzeIntel,
  fetchInstrumentsCached,
  fetchIntelAccuracy,
  fetchIntelGuard,
  fetchIntelHistory,
  type IntelAccuracy,
  type IntelAnalyzeResponse,
  type IntelGuardStatus,
  type IntelMessage,
  type IntelRun,
} from "@/lib/api";
import { fmtPct, fmtPrice } from "@/lib/format";
import { TIMEFRAMES, type Market, type Timeframe } from "@/lib/types";

const MARKETS: { key: Market; label: string }[] = [
  { key: "crypto", label: "Crypto" },
  { key: "india", label: "India" },
  { key: "forex", label: "Forex" },
  { key: "indices", label: "Indices" },
];

const SYMBOLS: Record<Market, string[]> = {
  crypto: ["BTC", "ETH", "SOL"],
  india: ["NIFTY50", "BANKNIFTY", "SENSEX"],
  forex: ["EUR/USD", "GBP/USD", "USD/JPY"],
  indices: ["SP500", "DJIA", "NIKKEI"],
};

const EXAMPLES = [
  "Is this a good long here?",
  "Find a swing setup with tight risk",
  "Is a breakout likely today?",
];

function actionTone(a: string): "bull" | "bear" | "gold" {
  return a === "BUY" ? "bull" : a === "SELL" ? "bear" : "gold";
}

function roleBadge(role: string) {
  const map: Record<string, "bull" | "bear" | "gold" | "muted"> = {
    observation: "muted",
    hypothesis: "gold",
    challenge: "bear",
    decision: "bull",
    request: "muted",
  };
  return map[role] ?? "muted";
}

function EvidenceList({
  items,
  empty,
}: {
  items: { claim: string; source: string }[];
  empty: string;
}) {
  if (!items.length) return <p className="text-xs text-muted">{empty}</p>;
  return (
    <ul className="space-y-1.5">
      {items.map((e, i) => (
        <li key={i} className="flex items-start gap-2 text-xs leading-relaxed text-muted">
          <StatusDot tone={e.source.startsWith("candles") ? "gold" : "muted"} />
          <span>
            <span className="text-text">{e.claim}</span>
            <span className="ml-1.5 font-mono text-[10px] text-muted/70">{e.source}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function AgentActivity({ messages }: { messages: IntelMessage[] }) {
  const [open, setOpen] = useState(true);
  return (
    <Card
      title={`Agent activity (${messages.length})`}
      actions={
        <button
          onClick={() => setOpen((v) => !v)}
          className="text-[11px] text-muted hover:text-text"
        >
          {open ? "Hide" : "Show"}
          <ChevronDown
            className={`ml-1 inline h-3 w-3 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
      }
    >
      {open && (
        <ol className="relative space-y-3 border-l border-border/70 pl-4">
          {messages.map((m, i) => (
            <li key={i} className="relative">
              <span className="absolute -left-[21px] top-1 h-2 w-2 rounded-full bg-gold/80" />
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={roleBadge(m.role)}>{m.agent}</Badge>
                <span className="text-[10px] uppercase tracking-wider text-muted">{m.role}</span>
                {m.requested && (
                  <span className="text-[10px] text-gold">requested: {m.requested}</span>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">{m.summary}</p>
              {m.evidence.length > 0 && (
                <p className="mt-0.5 text-[10px] text-muted/70">
                  {m.evidence.length} evidence item{m.evidence.length === 1 ? "" : "s"}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export default function IntelPage() {
  const toast = useToast();
  const [market, setMarket] = useState<Market>("crypto");
  const [symbol, setSymbol] = useState("BTC");
  // full instrument catalog per market - static SYMBOLS is only the fallback
  const [marketSymbols, setMarketSymbols] = useState<Record<string, string[]>>({});
  const [timeframe, setTimeframe] = useState<Timeframe>("1h");
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<IntelAnalyzeResponse | null>(null);
  const [history, setHistory] = useState<IntelRun[]>([]);
  const [accuracy, setAccuracy] = useState<IntelAccuracy | null>(null);
  const [guard, setGuard] = useState<IntelGuardStatus | null>(null);

  const loadSide = useCallback(async () => {
    try {
      const [h, a, g] = await Promise.all([
        fetchIntelHistory(20),
        fetchIntelAccuracy(),
        fetchIntelGuard(),
      ]);
      setHistory(h.runs);
      setAccuracy(a);
      setGuard(g);
    } catch {
      // side panels are best-effort
    }
  }, []);

  useEffect(() => {
    void loadSide();
  }, [loadSide]);

  useEffect(() => {
    let cancelled = false;
    fetchInstrumentsCached(market)
      .then((r) => {
        if (cancelled) return;
        const syms = r.instruments.map((i) => i.symbol);
        if (syms.length > 0) setMarketSymbols((prev) => ({ ...prev, [market]: syms }));
      })
      .catch(() => {
        /* keep static fallback */
      });
    return () => {
      cancelled = true;
    };
  }, [market]);

  const symbols = marketSymbols[market] ?? SYMBOLS[market];

  useEffect(() => {
    if (!symbols.includes(symbol)) setSymbol(symbols[0]);
  }, [symbols, symbol]);

  const run = async () => {
    setBusy(true);
    try {
      const r = await analyzeIntel(market, symbol, timeframe, goal.trim());
      setResult(r);
      toast.success(`Analysis complete: ${r.decision.action}`);
      void loadSide();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Analysis failed");
    } finally {
      setBusy(false);
    }
  };

  const d = result?.decision;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        eyebrow="Intelligence"
        title="Autonomous Analysis"
        description="Goal-driven reasoning over real market data · agents investigate, challenge and decide · evidence in, decision out"
        actions={
          <div className="flex rounded-lg border border-border bg-panel p-1">
            {MARKETS.map((m) => (
              <button
                key={m.key}
                onClick={() => setMarket(m.key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  market === m.key
                    ? "bg-gold text-black shadow-[0_1px_3px_rgba(0,0,0,0.4)]"
                    : "text-muted hover:text-text"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        }
      />

      <Card title="Objective">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className={`${inputCls} w-44 font-mono`}
          >
            {symbols.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value as Timeframe)}
            className={`${inputCls} w-20 font-mono`}
          >
            {TIMEFRAMES.map((tf) => (
              <option key={tf} value={tf}>
                {tf}
              </option>
            ))}
          </select>
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !busy) void run();
            }}
            placeholder={EXAMPLES[0]}
            className={`${inputCls} min-w-48 flex-1`}
          />
          <Button variant="gold" disabled={busy} onClick={() => void run()}>
            <Play className="h-3.5 w-3.5" />
            {busy ? "Reasoning…" : "Run analysis"}
          </Button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              onClick={() => setGoal(ex)}
              className="rounded-full border border-border px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-gold/50 hover:text-gold"
            >
              {ex}
            </button>
          ))}
        </div>
      </Card>

      {busy && (
        <Card>
          <div className="flex items-center gap-3 py-6 text-sm text-muted">
            <Sparkles className="h-4 w-4 animate-spin-slow text-gold" />
            Agents investigating {symbol} on {timeframe}… market intelligence → strategy
            research → technical analysis → risk → critic
          </div>
        </Card>
      )}

      {d && (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card
              className="lg:col-span-2"
              title={`Decision · ${d.instrument} ${d.timeframe}`}
              actions={
                <span className="flex items-center gap-1.5">
                  <Badge tone={actionTone(d.action)}>{d.action}</Badge>
                  <Badge tone="muted">{d.regime}</Badge>
                  <Badge tone={d.source === "llm-assisted" ? "gold" : "muted"}>
                    {d.source}
                  </Badge>
                </span>
              }
            >
              <div className="mb-3">
                <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
                  <span>Confidence</span>
                  <span className="font-mono text-text">{d.confidence}/100</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-panel-2">
                  <div
                    className={`h-full rounded-full transition-all ${
                      d.action === "SELL" ? "bg-bear" : d.action === "BUY" ? "bg-bull" : "bg-gold"
                    }`}
                    style={{ width: `${d.confidence}%` }}
                  />
                </div>
                <p className="mt-1 text-[10px] leading-relaxed text-muted/70">
                  {d.confidence_method}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border border-border bg-panel-2/50 px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-muted">Entry zone</div>
                  <div className="mt-0.5 font-mono text-xs">
                    {d.entry_zone ? `${fmtPrice(d.entry_zone[0])} – ${fmtPrice(d.entry_zone[1])}` : "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-panel-2/50 px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-muted">Stop loss</div>
                  <div className="mt-0.5 font-mono text-xs text-bear">
                    {d.stop_loss ? fmtPrice(d.stop_loss) : "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-panel-2/50 px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-muted">Targets</div>
                  <div className="mt-0.5 font-mono text-xs text-bull">
                    {d.targets.length ? d.targets.map((t) => fmtPrice(t)).join(" · ") : "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-panel-2/50 px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-muted">R:R</div>
                  <div className="mt-0.5 font-mono text-xs">{d.risk_reward ?? "—"}</div>
                </div>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted">{d.rationale}</p>

              {d.invalidation.length > 0 && (
                <div className="mt-3">
                  <div className="text-[10px] uppercase tracking-wider text-muted">
                    Thesis invalidated if
                  </div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted">
                    {d.invalidation.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
              )}
              {d.alternatives.length > 0 && (
                <div className="mt-3">
                  <div className="text-[10px] uppercase tracking-wider text-muted">
                    Alternative explanations
                  </div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted">
                    {d.alternatives.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>

            <div className="space-y-4">
              <Card title="Live analysis status">
                <div className="space-y-2 text-xs text-muted">
                  <div className="flex items-center gap-2">
                    <StatusDot tone="bull" />
                    Analysis completed · {result?.timeframes.length ?? 0} timeframe(s) ·
                    regime {result?.regime}
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusDot tone={d.monitor ? "gold" : "muted"} />
                    {d.monitor
                      ? "Thesis registered for continuous monitoring"
                      : "HOLD — nothing registered for monitoring"}
                  </div>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-3.5 w-3.5 text-gold" />
                    Execution: paper only · real orders{" "}
                    {guard?.real_execution_enabled ? "enabled" : "disabled"}
                  </div>
                  {guard && (
                    <div className="rounded-lg border border-border bg-panel-2/50 px-3 py-2 font-mono text-[10px] leading-relaxed">
                      max order {guard.limits.max_order_notional} · max positions{" "}
                      {guard.limits.max_open_positions} · max daily loss{" "}
                      {guard.limits.max_daily_loss_pct}% · emergency stop{" "}
                      {guard.kill_switch ? "ENGAGED" : "ready"}
                    </div>
                  )}
                </div>
              </Card>

              <Card title="Performance & accuracy">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="font-mono text-lg text-gold">
                      {accuracy ? `${Math.round((accuracy.win_rate ?? 0) * 100)}%` : "—"}
                    </div>
                    <div className="text-[10px] uppercase tracking-wider text-muted">Win rate</div>
                  </div>
                  <div>
                    <div className="font-mono text-lg text-text">
                      {accuracy ? accuracy.decided : "—"}
                    </div>
                    <div className="text-[10px] uppercase tracking-wider text-muted">Decided</div>
                  </div>
                  <div>
                    <div
                      className={`font-mono text-lg ${(accuracy?.avg_pnl_pct ?? 0) >= 0 ? "text-bull" : "text-bear"}`}
                    >
                      {accuracy ? fmtPct(accuracy.avg_pnl_pct) : "—"}
                    </div>
                    <div className="text-[10px] uppercase tracking-wider text-muted">Avg PnL</div>
                  </div>
                </div>
                <p className="mt-2 text-[10px] leading-relaxed text-muted/70">
                  Outcomes are measured from actual prices after the thesis was registered.
                  Learning is measurement-driven; nothing self-modifies.
                </p>
              </Card>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={`Supporting evidence (${d.evidence_for.length})`}>
              <EvidenceList items={d.evidence_for} empty="No supporting evidence." />
            </Card>
            <Card title={`Contradicting evidence (${d.evidence_against.length})`}>
              <EvidenceList items={d.evidence_against} empty="No contradictions found." />
            </Card>
          </div>

          <AgentActivity messages={result?.messages ?? []} />
        </>
      )}

      {!d && !busy && (
        <EmptyState
          icon={<Brain className="h-4 w-4" />}
          title="No analysis yet"
          description="Pick a market, symbol and timeframe, describe what you want to know, and run the agents."
        />
      )}

      <Card title={`Thesis history${history.length ? ` (${history.length})` : ""}`}>
        {!history.length ? (
          <p className="text-xs text-muted">
            Past analyses appear here (decision, confidence, regime and goal).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-muted">
                  <th className="py-2 pr-4">Instrument</th>
                  <th className="py-2 pr-4">Call</th>
                  <th className="py-2 pr-4">Confidence</th>
                  <th className="py-2 pr-4">Regime</th>
                  <th className="py-2 pr-4">Goal</th>
                  <th className="py-2 pr-4">When</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {history.map((r) => (
                  <tr key={r.id} className="border-t border-border/60">
                    <td className="py-1.5 pr-4">
                      {r.symbol} <span className="text-muted">{r.timeframe}</span>
                    </td>
                    <td className="py-1.5 pr-4">
                      <Badge tone={actionTone(r.decision?.action ?? "HOLD")}>
                        {r.decision?.action ?? "HOLD"}
                      </Badge>
                    </td>
                    <td className="py-1.5 pr-4">{r.decision?.confidence ?? "—"}</td>
                    <td className="py-1.5 pr-4 text-muted">{r.regime}</td>
                    <td className="max-w-52 truncate py-1.5 pr-4 text-muted">
                      {r.goal || "—"}
                    </td>
                    <td className="py-1.5 pr-4 text-muted">
                      {r.created_at ? new Date(r.created_at).toLocaleString() : "now"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="flex items-center gap-1.5 text-[11px] text-muted">
        <Gauge className="h-3 w-3" />
        Deterministic tools compute every number · AI may only interpret and challenge ·
        decisions degrade to HOLD when evidence is insufficient.
      </p>
    </div>
  );
}
