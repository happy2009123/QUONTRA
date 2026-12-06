"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  CrosshairMode,
  ColorType,
  LineStyle,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type IPriceLine,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import { fetchCandles, wsUrl, type AnalyzeResponse, type CandlesResponse } from "@/lib/api";
import type { Market, Timeframe } from "@/lib/types";
import { fmtTime } from "@/lib/format";

const TIMEFRAMES: Timeframe[] = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1D", "1W"];

function timeframeSeconds(tf: Timeframe): number {
  return (
    { "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "2h": 7200, "4h": 14400, "1D": 86400, "1W": 604800 } as Record<Timeframe, number>
  )[tf];
}

export interface LastCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

interface Props {
  market: Market;
  symbol: string;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  analysis?: AnalyzeResponse | null;
  onStatusChange?: (status: ChartStatus) => void;
  /** hide the built-in header — parents can render a custom one */
  hideHeader?: boolean;
  /** candle lookback limit (default 400, backend max 1500) */
  limit?: number;
  /** notified whenever the newest candle changes (REST load + live ticks) */
  onLastCandle?: (c: LastCandle | null) => void;
}

export interface ChartStatus {
  loading: boolean;
  error: string | null;
  source: string | null;
  lastUpdateMs: number | null;
  stale: boolean;
  wsConnected: boolean;
  candleCount: number;
}

export default function PriceChart({
  market,
  symbol,
  timeframe,
  onTimeframeChange,
  analysis,
  onStatusChange,
  hideHeader = false,
  limit,
  onLastCandle,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onLastCandleRef = useRef(onLastCandle);
  useEffect(() => {
    onLastCandleRef.current = onLastCandle;
  }, [onLastCandle]);

  const [status, setStatus] = useState<ChartStatus>({
    loading: true,
    error: null,
    source: null,
    lastUpdateMs: null,
    stale: false,
    wsConnected: false,
    candleCount: 0,
  });
  const [fullscreen, setFullscreen] = useState(false);
  const lastCandleRef = useRef<LastCandle | null>(null);

  const publishLast = useCallback((c: LastCandle | null) => {
    lastCandleRef.current = c;
    onLastCandleRef.current?.(c);
  }, []);

  const updateStatus = useCallback((patch: Partial<ChartStatus>) => {
    setStatus((prev) => ({ ...prev, ...patch }));
  }, []);

  // mirror status to parent (never call parent setState during our render)
  useEffect(() => {
    onStatusChange?.(status);
  }, [status, onStatusChange]);

  // ---------------------------------------------------------- chart setup
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#8b8b93",
        fontFamily: "var(--font-geist-sans), system-ui",
      },
      grid: {
        vertLines: { color: "rgba(35,35,38,0.6)" },
        horzLines: { color: "rgba(35,35,38,0.6)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#d4af37", width: 1, style: 3, labelBackgroundColor: "#d4af37" },
        horzLine: { color: "#d4af37", width: 1, style: 3, labelBackgroundColor: "#d4af37" },
      },
      rightPriceScale: { borderColor: "#232326" },
      timeScale: { borderColor: "#232326", timeVisible: true, secondsVisible: false },
      autoSize: true,
      handleScroll: true,
      handleScale: true,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#16c784",
      downColor: "#ea3943",
      borderUpColor: "#16c784",
      borderDownColor: "#ea3943",
      wickUpColor: "rgba(22,199,132,0.75)",
      wickDownColor: "rgba(234,57,67,0.75)",
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "vol",
    });
    chart.priceScale("vol").applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    markersRef.current = createSeriesMarkers(candleSeries, []);

    return () => {
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      markersRef.current = null;
    };
  }, []);

  // ------------------------------------------------- load candles (REST)
  const loadCandles = useCallback(async () => {
    updateStatus({ loading: true, error: null });
    publishLast(null);
    try {
      const data: CandlesResponse = await fetchCandles(market, symbol, timeframe, limit ?? 400);
      const cs = candleSeriesRef.current;
      const vs = volumeSeriesRef.current;
      if (!cs || !vs) return;
      const candleData = data.candles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }));
      const volData = data.candles.map((c) => ({
        time: c.time as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? "rgba(22,199,132,0.35)" : "rgba(234,57,67,0.35)",
      }));
      cs.setData(candleData);
      vs.setData(volData);
      chartRef.current?.timeScale().fitContent();
      const last = data.candles[data.candles.length - 1];
      publishLast(last ?? null);
      updateStatus({
        loading: false,
        source: data.source,
        // freshness = when WE received the data, not the candle's open time
        lastUpdateMs: Date.now(),
        stale: false,
        candleCount: data.candles.length,
      });
    } catch (e) {
      updateStatus({
        loading: false,
        error: e instanceof Error ? e.message : "Failed to load candles",
        stale: true,
      });
    }
  }, [market, symbol, timeframe, limit, updateStatus, publishLast]);

  useEffect(() => {
    loadCandles();
  }, [loadCandles]);

  // --------------------------------------- live updates via WebSocket
  useEffect(() => {
    let cancelled = false;
    let staleTimer: ReturnType<typeof setInterval> | null = null;

    function connect() {
      if (cancelled) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl());
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ op: "subscribe", symbols: [symbol], market }));
        updateStatus({ wsConnected: true });
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "quote" && msg.data?.symbol === symbol) {
            const q = msg.data;
            const cs = candleSeriesRef.current;
            const vs = volumeSeriesRef.current;
            if (!cs || !q.last) return;
            const t = Math.floor(q.timestamp / 1000);
            // live tick updates the current (or new) candle without reload
            const tfSeconds = timeframeSeconds(timeframe);
            const bucket = Math.floor(t / tfSeconds) * tfSeconds;
            const prev = lastCandleRef.current;
            if (prev && prev.time === bucket) {
              const next = {
                time: bucket as UTCTimestamp,
                open: prev.open,
                high: Math.max(prev.high, q.last),
                low: Math.min(prev.low, q.last),
                close: q.last,
                volume: prev.volume ?? 0,
              };
              cs.update(next);
              publishLast(next);
              vs?.update({
                time: bucket as UTCTimestamp,
                value: next.volume,
                color:
                  next.close >= next.open
                    ? "rgba(22,199,132,0.35)"
                    : "rgba(234,57,67,0.35)",
              });
            } else {
              const next = {
                time: bucket as UTCTimestamp,
                open: q.last,
                high: q.last,
                low: q.last,
                close: q.last,
                volume: 0,
              };
              cs.update(next);
              publishLast(next);
              vs?.update({
                time: bucket as UTCTimestamp,
                value: 0,
                color: "rgba(22,199,132,0.35)",
              });
            }
            updateStatus({ lastUpdateMs: Date.now(), stale: false });
          } else if (msg.type === "heartbeat") {
            if (msg.stale) updateStatus({ stale: true });
          }
        } catch {
          /* malformed frame ignored */
        }
      };
      ws.onclose = () => {
        updateStatus({ wsConnected: false });
        scheduleReconnect();
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          /* already closed */
        }
      };
    }

    function scheduleReconnect() {
      if (cancelled) return;
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      reconnectRef.current = setTimeout(connect, 3000);
    }

    connect();

    // client-side staleness watchdog (never signals from stale data silently)
    staleTimer = setInterval(() => {
      setStatus((prev) => {
        if (prev.lastUpdateMs && Date.now() - prev.lastUpdateMs > 60_000) {
          return { ...prev, stale: true };
        }
        return prev;
      });
    }, 10_000);

    return () => {
      cancelled = true;
      if (staleTimer) clearInterval(staleTimer);
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      try {
        wsRef.current?.close();
      } catch {
        /* noop */
      }
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, timeframe, market]);

  // ------------------------------------- overlays: SL / targets / markers
  useEffect(() => {
    const cs = candleSeriesRef.current;
    if (!cs) return;
    // clear previous price lines
    for (const line of priceLinesRef.current) {
      try {
        cs.removePriceLine(line);
      } catch {
        /* series replaced */
      }
    }
    priceLinesRef.current = [];
    markersRef.current?.setMarkers([]);

    const sig = analysis?.signal;
    if (!sig) return;

    const mk = (price: number, title: string, color: string, style: LineStyle = LineStyle.Dashed) =>
      priceLinesRef.current.push(
        cs.createPriceLine({
          price,
          color,
          lineWidth: 1,
          lineStyle: style,
          axisLabelVisible: true,
          title,
        })
      );

    if (sig.direction === "BUY" || sig.direction === "SELL") {
      if (sig.entry != null) mk(sig.entry, "ENTRY", "#d4af37", LineStyle.Dashed);
      if (sig.stop_loss != null) mk(sig.stop_loss, "SL", "#ea3943", LineStyle.LargeDashed);
      sig.targets.forEach((t, i) => mk(t, `T${i + 1}`, "#16c784", LineStyle.Dotted));
    }

    const ctx = analysis?.signal.context as
      | { support_resistance?: { level: number; kind: string }[]; unmitigated_fvgs?: { top: number; bottom: number; kind: string }[] }
      | undefined;
    ctx?.support_resistance?.slice(0, 4).forEach((lv) => {
      mk(
        lv.level,
        lv.kind === "support" ? "S" : "R",
        lv.kind === "support" ? "rgba(22,199,132,0.5)" : "rgba(234,57,67,0.5)",
        LineStyle.Dotted
      );
    });
    // FVG midlines as annotations
    ctx?.unmitigated_fvgs?.slice(0, 3).forEach((g) => {
      mk(
        (g.top + g.bottom) / 2,
        g.kind === "bullish" ? "FVG↑" : "FVG↓",
        "rgba(212,175,55,0.55)",
        LineStyle.Solid
      );
    });

    // entry/exit markers
    const markers: SeriesMarker<Time>[] = [];
    if (sig.direction === "BUY" && sig.entry != null) {
      markers.push({
        time: Math.floor(Date.now() / 1000) - 60 as UTCTimestamp,
        position: "belowBar",
        color: "#16c784",
        shape: "arrowUp",
        text: "BUY",
      });
    } else if (sig.direction === "SELL" && sig.entry != null) {
      markers.push({
        time: Math.floor(Date.now() / 1000) - 60 as UTCTimestamp,
        position: "aboveBar",
        color: "#ea3943",
        shape: "arrowDown",
        text: "SELL",
      });
    }
    if (markers.length) markersRef.current?.setMarkers(markers);
  }, [analysis]);

  // --------------------------------------------------------- staleness tick
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const toggleFullscreen = () => {
    const el = containerRef.current?.parentElement?.parentElement;
    if (!document.fullscreenElement) {
      el?.requestFullscreen?.().catch(() => undefined);
    } else {
      document.exitFullscreen?.().catch(() => undefined);
    }
  };

  // keep the button in sync with ESC / native exits
  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const age = status.lastUpdateMs ? nowMs - status.lastUpdateMs : null;

  return (
    <div className="flex h-full min-h-0 flex-col rounded-lg border border-border bg-panel">
      {/* header */}
      {!hideHeader && (
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <span className="text-sm font-medium text-text">{symbol}</span>
        <span className="rounded border border-border px-1.5 py-0.5 text-[10px] uppercase text-muted">
          {market}
        </span>

        <div className="flex flex-wrap gap-1">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              onClick={() => onTimeframeChange(tf)}
              className={`rounded px-2 py-1 text-[11px] transition-colors ${
                tf === timeframe
                  ? "bg-gold text-black"
                  : "text-muted hover:bg-panel-2 hover:text-text"
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-2 text-[11px]">
          {status.wsConnected ? (
            <span className="flex items-center gap-1 text-bull">
              <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-bull" />
              LIVE
            </span>
          ) : (
            <span className="text-bear">WS OFF</span>
          )}
          {status.stale && (
            <span className="rounded border border-bear/50 bg-bear/10 px-1.5 py-0.5 text-bear">
              STALE DATA
            </span>
          )}
          <span className="text-muted" title={status.source ?? undefined}>
            {status.source ?? "—"}
          </span>
          <span className="text-muted">
            {status.lastUpdateMs
              ? fmtTime(Math.floor(status.lastUpdateMs / 1000))
              : "—"}
          </span>
          <button
            onClick={toggleFullscreen}
            className="rounded border border-border px-2 py-1 text-muted hover:border-gold/50 hover:text-gold"
            title="Fullscreen"
          >
            {fullscreen ? "⛶" : "⤢"}
          </button>
        </div>
      </div>
      )}

      {/* status banner */}
      {status.error && (
        <div className="border-b border-bear/40 bg-bear/10 px-3 py-2 text-xs text-bear">
          {status.error} — no signal can be generated from invalid data.
        </div>
      )}
      {status.stale && !status.error && (
        <div className="border-b border-gold/40 bg-gold/10 px-3 py-2 text-xs text-gold">
          Data is stale (last update {age ? Math.round(age / 1000) : "?"}s ago). Signals
          are suppressed until fresh data arrives.
        </div>
      )}

      {/* chart */}
      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="absolute inset-0" />
        {status.loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-panel/70 text-sm text-muted">
            Loading {symbol} · {timeframe}…
          </div>
        )}
      </div>
    </div>
  );
}
