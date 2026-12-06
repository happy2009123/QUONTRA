"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchCandles, fetchInstruments, wsUrl } from "@/lib/api";
import type { Instrument, Market } from "@/lib/types";

export interface SnapRow {
  symbol: string;
  display: string;
  last: number;
  /** % change vs the close ~24h ago (1h candles) */
  change24h: number;
  /** recent hourly closes, oldest first — sparkline data */
  closes: number[];
  volume24h: number;
  /** close ~24h ago — baseline for live change updates */
  baseline: number;
}

export interface Snapshot {
  rows: SnapRow[];
  instruments: Instrument[];
  loading: boolean;
  error: string | null;
  refreshedAt: number | null;
}

/**
 * Snapshot of recent price + 24h change for a market's instruments.
 * One REST sweep (instruments + 1h candles) then live `last` updates over WS.
 * Pass `preferred` to restrict candle fetches to specific symbols (ticker bar).
 */
export function useMarketSnapshot(
  market: Market,
  opts: { limit?: number; preferred?: string[]; refreshMs?: number } = {}
): Snapshot {
  const { limit = 12, preferred, refreshMs = 60_000 } = opts;
  const [snap, setSnap] = useState<Snapshot>({
    rows: [],
    instruments: [],
    loading: true,
    error: null,
    refreshedAt: null,
  });
  const preferredKey = preferred ? preferred.join(",") : "";

  const load = useCallback(async () => {
    try {
      const inst = await fetchInstruments(market);
      const pool = inst.instruments;
      const wanted =
        preferredKey.length > 0
          ? preferredKey
              .split(",")
              .map((s) => s.toUpperCase())
              .map((s) => pool.find((i) => i.symbol.toUpperCase() === s || i.symbol.split(/[:/]/)[0].toUpperCase() === s))
              .filter((x): x is NonNullable<typeof x> => Boolean(x))
          : [];
      const chosen =
        wanted.length > 0
          ? wanted
          : pool.slice(0, limit);
      const target = preferredKey.length > 0 ? chosen : pool.slice(0, limit);

      const rows = await Promise.all(
        target.map(async (i) => {
          try {
            const c = await fetchCandles(market, i.symbol, "1h", 25);
            const cs = c.candles;
            if (cs.length < 2) return null;
            const baseline = cs[0].close;
            const last = cs[cs.length - 1].close;
            return {
              symbol: i.symbol,
              display: i.display || i.symbol,
              last,
              change24h: baseline ? ((last - baseline) / baseline) * 100 : 0,
              closes: cs.map((x) => x.close),
              volume24h: cs.reduce((a, x) => a + (x.volume || 0), 0),
              baseline,
            } satisfies SnapRow;
          } catch {
            return null;
          }
        })
      );
      const clean = rows.filter((r): r is SnapRow => r !== null);
      setSnap({
        rows: clean,
        instruments: inst.instruments,
        loading: false,
        error: null,
        refreshedAt: Date.now(),
      });
    } catch (e) {
      setSnap((p) => ({
        ...p,
        loading: false,
        error: e instanceof Error ? e.message : "Failed to load market snapshot",
      }));
    }
  }, [market, limit, preferredKey]);

  useEffect(() => {
    setSnap((p) => ({ ...p, loading: true, error: null }));
    load();
    const id = window.setInterval(load, refreshMs);
    return () => window.clearInterval(id);
  }, [load, refreshMs]);

  // live last-price updates (keeps change24h honest against the fixed baseline)
  useEffect(() => {
    if (snap.rows.length === 0) return;
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnect: ReturnType<typeof setTimeout> | null = null;
    const symbols = snap.rows.map((r) => r.symbol);

    const connect = () => {
      if (cancelled) return;
      try {
        ws = new WebSocket(wsUrl());
      } catch {
        reconnect = setTimeout(connect, 4000);
        return;
      }
      ws.onopen = () => ws?.send(JSON.stringify({ op: "subscribe", symbols, market }));
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type !== "quote" || !msg.data) return;
          const q = msg.data;
          setSnap((prev) => ({
            ...prev,
            rows: prev.rows.map((r) =>
              r.symbol === q.symbol && q.last
                ? {
                    ...r,
                    last: q.last,
                    change24h: r.baseline ? ((q.last - r.baseline) / r.baseline) * 100 : r.change24h,
                    closes:
                      r.closes.length > 0
                        ? [...r.closes.slice(0, -1), q.last]
                        : r.closes,
                  }
                : r
            ),
          }));
        } catch {
          /* malformed frame */
        }
      };
      ws.onclose = () => {
        if (!cancelled) reconnect = setTimeout(connect, 4000);
      };
    };
    connect();
    return () => {
      cancelled = true;
      if (reconnect) clearTimeout(reconnect);
      try {
        ws?.close();
      } catch {
        /* noop */
      }
    };
    // socket is keyed by the symbol list; market is stable per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap.rows.length === 0 ? "empty" : snap.rows.map((r) => r.symbol).join(",")]);

  return snap;
}
