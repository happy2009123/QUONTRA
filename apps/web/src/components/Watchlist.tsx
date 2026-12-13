"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchInstruments,
  fetchMarketStatus,
  fetchQuote,
  wsUrl,
  type MarketStatusResponse,
} from "@/lib/api";
import type { Instrument, Market } from "@/lib/types";
import { fmtCompact, fmtPrice } from "@/lib/format";

interface QuoteRow {
  last: number;
  bid: number;
  ask: number;
  timestamp: number;
}

interface Props {
  market: Market;
  onMarketChange: (m: Market) => void;
  selected: string;
  onSelect: (symbol: string) => void;
}

const MARKETS: { key: Market; label: string }[] = [
  { key: "crypto", label: "Crypto (Hyperliquid)" },
  { key: "india", label: "India (NSE/BSE)" },
  { key: "forex", label: "Forex" },
  { key: "indices", label: "World Indices" },
];

export default function Watchlist({ market, onMarketChange, selected, onSelect }: Props) {
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [quotes, setQuotes] = useState<Record<string, QuoteRow>>({});
  const [status, setStatus] = useState<MarketStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqIdRef = useRef(0);

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const [inst, st] = await Promise.all([
        fetchInstruments(market),
        fetchMarketStatus(market).catch(() => null),
      ]);
      if (reqId !== reqIdRef.current) return;
      setInstruments(inst.instruments);
      setStatus(st);
      // fetch initial quotes for visible instruments (REST snapshot)
      const visible = inst.instruments.slice(0, 15);
      const entries = await Promise.all(
        visible.map(async (i) => {
          try {
            const q = await fetchQuote(market, i.symbol);
            return [
              i.symbol,
              {
                last: Number(q.last),
                bid: Number(q.bid),
                ask: Number(q.ask),
                timestamp: Number(q.timestamp),
              },
            ] as const;
          } catch {
            return null;
          }
        })
      );
      if (reqId !== reqIdRef.current) return;
      const map: Record<string, QuoteRow> = {};
      for (const e of entries) if (e) map[e[0]] = e[1];
      setQuotes(map);
    } catch (e) {
      if (reqId !== reqIdRef.current) return;
      setError(e instanceof Error ? e.message : "Failed to load instruments");
      setInstruments([]);
    } finally {
      if (reqId === reqIdRef.current) setLoading(false);
    }
  }, [market]);

  useEffect(() => {
    load();
  }, [load]);

  // live quote stream for this market's instruments
  useEffect(() => {
    if (instruments.length === 0) return;
    let cancelled = false;
    // backend caps subscriptions at 50 symbols per socket
    const symbols = instruments.slice(0, 50).map((i) => i.symbol);

    const connect = () => {
      if (cancelled) return;
      const scheduleReconnect = () => {
        if (cancelled || reconnectRef.current != null) return;
        reconnectRef.current = setTimeout(() => {
          reconnectRef.current = null;
          connect();
        }, 4000);
      };
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl());
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;
      ws.onopen = () =>
        ws.send(JSON.stringify({ op: "subscribe", symbols, market }));
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "quote" && msg.data) {
            const q = msg.data;
            setQuotes((prev) => ({
              ...prev,
              [q.symbol]: {
                last: q.last,
                bid: q.bid,
                ask: q.ask,
                timestamp: q.timestamp,
              },
            }));
          }
        } catch {
          /* ignore malformed */
        }
      };
      ws.onclose = () => scheduleReconnect();
    };
    connect();
    return () => {
      cancelled = true;
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      reconnectRef.current = null;
      try {
        wsRef.current?.close();
      } catch {
        /* noop */
      }
    };
    // `market` is intentionally not a dep: the socket is keyed by `instruments`,
    // which is replaced wholesale whenever the market changes (load() always
    // sets a fresh array), so the closure market is always the matching one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instruments]);

  const filtered = search
    ? instruments.filter((i) =>
        (i.symbol + i.display).toLowerCase().includes(search.toLowerCase())
      )
    : instruments;

  return (
    <div className="flex h-full flex-col rounded-lg border border-border bg-panel">
      <div className="border-b border-border px-4 py-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-gold">Market Watchlist</h2>
          {status && (
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] ${
                status.open ? "bg-bull/15 text-bull" : "bg-panel-2 text-muted"
              }`}
              title={status.description}
            >
              {status.open ? "OPEN" : "CLOSED"}
            </span>
          )}
        </div>
        <select
          value={market}
          onChange={(e) => onMarketChange(e.target.value as Market)}
          className="mt-2 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-xs outline-none focus:border-gold"
        >
          {MARKETS.map((m) => (
            <option key={m.key} value={m.key}>
              {m.label}
            </option>
          ))}
        </select>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search instrument…"
          className="mt-2 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-xs outline-none placeholder:text-muted focus:border-gold"
        />
        {status && (
          <p className="mt-1.5 text-[10px] text-muted">{status.description}</p>
        )}
      </div>

      {error && (
        <div className="border-b border-bear/40 bg-bear/10 px-3 py-2 text-[11px] text-bear">
          {error}
          <button onClick={load} className="ml-2 underline">
            retry
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && instruments.length === 0 && (
          <div className="p-4 text-center text-xs text-muted">Loading instruments…</div>
        )}
        {!loading && instruments.length === 0 && !error && (
          <div className="p-4 text-center text-xs text-muted">No instruments available.</div>
        )}
        <table className="w-full text-xs">
          <tbody>
            {filtered.map((i) => {
              const q = quotes[i.symbol];
              const active = i.symbol === selected;
              return (
                <tr
                  key={i.symbol}
                  onClick={() => onSelect(i.symbol)}
                  className={`cursor-pointer border-b border-border/50 transition-colors ${
                    active ? "bg-panel-2" : "hover:bg-panel-2/60"
                  }`}
                >
                  <td className="px-4 py-2">
                    <div
                      className={`truncate font-medium ${active ? "text-gold" : "text-text"}`}
                      title={i.display || i.symbol}
                    >
                      {i.symbol}
                    </div>
                    {i.metadata && typeof i.metadata.mark_px !== "undefined" && (
                      <div className="text-[10px] text-muted">
                        vol {fmtCompact(Number(i.metadata.day_volume))} · mark{" "}
                        {fmtPrice(Number(i.metadata.mark_px))}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-2 text-right font-mono">
                    {q ? fmtPrice(q.last) : <span className="text-muted">—</span>}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {q ? (
                      <span className="font-mono text-[10px] text-muted">
                        {fmtPrice(q.bid)} / {fmtPrice(q.ask)}
                      </span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="border-t border-border px-4 py-2 text-[10px] text-muted">
        {instruments.length} instruments · {Object.keys(quotes).length} quotes ·
        live stream covers the top 50
      </div>
    </div>
  );
}
