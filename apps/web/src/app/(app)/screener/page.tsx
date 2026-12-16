"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownUp, RefreshCw, Sparkles } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  SkeletonRows,
} from "@/components/ui";
import { fetchNlScreener, fetchScreener, type NlScreenSpec, type ScreenerRow } from "@/lib/api";
import type { Market } from "@/lib/types";
import { fmtCompact, fmtPrice } from "@/lib/format";

type SortKey = "symbol" | "last" | "change_pct" | "volume" | "range";

const MARKETS: { key: Market; label: string }[] = [
  { key: "crypto", label: "Crypto" },
  { key: "india", label: "India" },
  { key: "forex", label: "Forex" },
  { key: "indices", label: "Indices" },
];

const COLUMNS: { key: SortKey; label: string; align: string }[] = [
  { key: "symbol", label: "Symbol", align: "text-left" },
  { key: "last", label: "Last", align: "text-right" },
  { key: "change_pct", label: "Chg %", align: "text-right" },
  { key: "range", label: "Day range", align: "text-left" },
  { key: "volume", label: "Volume", align: "text-right" },
];

export default function ScreenerPage() {
  const router = useRouter();
  const [market, setMarket] = useState<Market>("crypto");
  const [rows, setRows] = useState<ScreenerRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cached, setCached] = useState(false);
  const [filter, setFilter] = useState("");
  const [nlQuery, setNlQuery] = useState("");
  const [nlBusy, setNlBusy] = useState(false);
  const [nlSpec, setNlSpec] = useState<NlScreenSpec | null>(null);
  const nlActive = useRef(false);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({
    key: "change_pct",
    desc: true,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetchScreener(market, 50);
      setRows(r.rows);
      setCached(r.cached);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load screener");
    } finally {
      setLoading(false);
    }
  }, [market]);

  useEffect(() => {
    setRows(null);
    void load();
    const t = window.setInterval(() => {
      if (!nlActive.current) void load();
    }, 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  const runNl = async () => {
    const q = nlQuery.trim();
    if (!q) return;
    setNlBusy(true);
    try {
      const r = await fetchNlScreener(q, market, 50);
      nlActive.current = true;
      setRows(r.rows);
      setNlSpec(r.spec);
      setCached(false);
      setError(r.rows.length === 0 ? "No instruments match that description." : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI screen failed");
    } finally {
      setNlBusy(false);
    }
  };

  const clearNl = () => {
    nlActive.current = false;
    setNlSpec(null);
    setNlQuery("");
    void load();
  };

  const visible = useMemo(() => {
    if (!rows) return [];
    const f = filter.trim().toLowerCase();
    const filtered = f
      ? rows.filter(
          (r) =>
            r.symbol.toLowerCase().includes(f) || r.display.toLowerCase().includes(f)
        )
      : rows;
    const val = (r: ScreenerRow, k: SortKey): number | string => {
      if (k === "symbol") return r.symbol.toLowerCase();
      if (k === "range") {
        const span = r.high - r.low;
        return span > 0 ? (r.last - r.low) / span : 0;
      }
      if (k === "change_pct") return r.change_pct ?? -Infinity;
      return r[k];
    };
    return [...filtered].sort((a, b) => {
      const va = val(a, sort.key);
      const vb = val(b, sort.key);
      const cmp = typeof va === "string" ? va.localeCompare(vb as string) : va - (vb as number);
      return sort.desc ? -cmp : cmp;
    });
  }, [rows, filter, sort]);

  const toggleSort = (key: SortKey) =>
    setSort((s) =>
      s.key === key ? { key, desc: !s.desc } : { key, desc: key !== "symbol" }
    );

  const openChart = (r: ScreenerRow) =>
    router.push(`/chart?market=${market}&symbol=${encodeURIComponent(r.symbol)}`);

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        eyebrow="Research"
        title="Screener"
        description="Daily scan across markets — price, day change, range and volume"
        actions={
          <div className="flex items-center gap-2">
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
            <Button variant="ghost" size="sm" disabled={loading} onClick={() => void load()}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        }
      />

      {error && (
        <div className="rounded-lg border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={nlQuery}
          onChange={(e) => setNlQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void runNl();
          }}
          placeholder={'Describe a screen… e.g. "india stocks up more than 2% with volume"'}
          className="w-full max-w-xl rounded-lg border border-border bg-panel px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted/70 focus:border-gold/70"
        />
        <Button
          variant="gold"
          size="sm"
          disabled={nlBusy || !nlQuery.trim()}
          onClick={() => void runNl()}
        >
          <Sparkles className="h-3.5 w-3.5" />
          {nlBusy ? "Screening…" : "AI screen"}
        </Button>
      </div>

      {nlSpec && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gold/30 bg-gold/5 px-3 py-2 text-xs">
          <span className="font-medium text-gold">Interpreted as</span>
          {nlSpec.understood.map((u) => (
            <span
              key={u}
              className="rounded border border-border bg-panel px-2 py-0.5 font-mono text-[11px] text-muted"
            >
              {u}
            </span>
          ))}
          <button onClick={clearNl} className="ml-auto text-muted hover:text-text">
            Clear
          </button>
        </div>
      )}

      <div className="flex items-center gap-3">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter symbols…"
          className="w-64 rounded-lg border border-border bg-panel px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted/70 focus:border-gold/70"
        />
        <span className="text-[11px] text-muted">
          {visible.length} instrument{visible.length === 1 ? "" : "s"}
          {cached ? " · cached" : ""}
        </span>
      </div>

      <Card>
        {rows === null && loading ? (
          <SkeletonRows rows={8} />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<ArrowDownUp className="h-4 w-4" />}
            title={rows && rows.length === 0 ? "No data for this market" : "No matches"}
            description={
              rows && rows.length === 0
                ? "The provider returned no instruments — try another market."
                : "Adjust the filter to see instruments."
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                  {COLUMNS.map((c) => (
                    <th
                      key={c.key}
                      className={`cursor-pointer select-none py-2 pr-4 hover:text-text ${c.align}`}
                      onClick={() => toggleSort(c.key)}
                    >
                      <span className="inline-flex items-center gap-1">
                        {c.label}
                        {sort.key === c.key && (
                          <ArrowDownUp className="h-3 w-3 text-gold" />
                        )}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const chg = r.change_pct;
                  const span = r.high - r.low;
                  const pos = span > 0 ? ((r.last - r.low) / span) * 100 : 50;
                  return (
                    <tr
                      key={r.symbol}
                      onClick={() => openChart(r)}
                      className="cursor-pointer border-b border-border/60 transition-colors last:border-0 hover:bg-panel-2"
                    >
                      <td className="py-2.5 pr-4">
                        <div className="font-medium">{r.symbol}</div>
                        <div className="text-[11px] text-muted">{r.display}</div>
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                        {fmtPrice(r.last)}
                      </td>
                      <td
                        className={`py-2.5 pr-4 text-right font-mono tabular-nums ${
                          chg == null ? "text-muted" : chg >= 0 ? "text-bull" : "text-bear"
                        }`}
                      >
                        {chg == null
                          ? "—"
                          : `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`}
                      </td>
                      <td className="py-2.5 pr-4">
                        <div className="flex items-center gap-2">
                          <span className="w-14 shrink-0 font-mono text-[10px] text-muted">
                            {fmtPrice(r.low)}
                          </span>
                          <span className="relative h-1.5 w-24 min-w-16 overflow-hidden rounded-full bg-panel-2">
                            <span
                              className={`absolute inset-y-0 left-0 rounded-full ${
                                (chg ?? 0) >= 0 ? "bg-bull/40" : "bg-bear/40"
                              }`}
                              style={{ width: `${Math.max(2, Math.min(100, pos))}%` }}
                            />
                            <span
                              className="absolute top-1/2 h-2.5 w-0.5 -translate-y-1/2 rounded bg-text"
                              style={{ left: `calc(${Math.max(1, Math.min(99, pos))}% - 1px)` }}
                            />
                          </span>
                          <span className="w-14 shrink-0 text-right font-mono text-[10px] text-muted">
                            {fmtPrice(r.high)}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-muted">
                        {r.volume > 0 ? fmtCompact(r.volume) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="text-[11px] text-muted">
        Click any row to open it on the chart · data refreshes every 60s ·
        <Badge tone="muted" className="ml-1.5">
          daily candles
        </Badge>
        <span className="ml-2">
          Crypto is live (Hyperliquid); India, Forex and Indices come from Yahoo and may be
          delayed.
        </span>
      </p>
    </div>
  );
}
