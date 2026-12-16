"use client";

import { clearSession, getAccessToken, refreshAccessToken } from "@/lib/supabase-browser";
import type {
  BacktestResult,
  Instrument,
  Market,
  PaperAccount,
  PaperOrder,
  Signal,
  Timeframe,
} from "@/lib/types";

const rawApiUrl = process.env.NEXT_PUBLIC_API_URL;
const API_URL =
  rawApiUrl && rawApiUrl.trim().length > 0
    ? rawApiUrl.trim().replace(/\/+$/, "")
    : "http://localhost:8000";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    auth?: boolean;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  let bearer: string | null = null;
  if (options.auth !== false) {
    bearer = await getAccessToken();
    if (bearer) headers["Authorization"] = `Bearer ${bearer}`;
  }

  const send = () =>
    fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });

  let res: Response;
  try {
    try {
      res = await send();
    } catch (e) {
      // One retry for idempotent GETs on fast failures (connection refused /
      // reset during a cold start). Timeouts are not retried — they mean the
      // backend is genuinely hanging.
      const isTimeout = e instanceof DOMException && e.name === "TimeoutError";
      if (method !== "GET" || isTimeout) throw e;
      await new Promise((r) => setTimeout(r, 2_000));
      res = await send();
    }
    // Access token may have expired mid-session: refresh once and replay
    // instead of bouncing a still-valid user to the login page.
    if (res.status === 401 && bearer && options.auth !== false) {
      const fresh = await refreshAccessToken();
      if (fresh && fresh !== bearer) {
        headers["Authorization"] = `Bearer ${fresh}`;
        res = await send();
      }
    }
  } catch (e) {
    const timedOut = e instanceof DOMException && e.name === "TimeoutError";
    const secs = Math.round(timeoutMs / 1000);
    throw new ApiError(
      0,
      timedOut
        ? `Backend timed out at ${API_URL} (${secs}s) — deep analysis can take a while; retry in a moment.`
        : `Backend unreachable at ${API_URL} — check NEXT_PUBLIC_API_URL (must be the https:// Render URL, no trailing path) and redeploy.`
    );
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text };
  }
  if (res.ok) {
    try {
      sessionStorage.removeItem("quontra.auth_bounce_at");
    } catch {
      // storage unavailable — guard simply persists
    }
    return data as T;
  }
  const raw = (data as { detail?: unknown })?.detail;
  let detail: string;
  if (typeof raw === "string") {
    detail = raw;
  } else if (Array.isArray(raw)) {
    detail = raw
      .map((d: { msg?: string; loc?: unknown[] }) =>
        typeof d?.msg === "string"
          ? `${(d.loc ?? []).slice(1).join(".")}: ${d.msg}`
          : JSON.stringify(d)
      )
      .join("; ");
  } else if (raw !== undefined && raw !== null) {
    detail = JSON.stringify(raw);
  } else {
    detail = `Request failed (${res.status})`;
  }
  // Session gone: no login page exists yet — surface the error directly.
  if (res.status === 401 && typeof window !== "undefined") {
    await clearSession();
    throw new ApiError(401, `Session rejected (${detail}). Local session cleared — reload the page.`);
  }
  throw new ApiError(res.status, detail);
}

// ---------------------------------------------------------------- markets
export interface InstrumentsResponse {
  market: Market;
  count: number;
  instruments: Instrument[];
}

export const fetchInstruments = (market: Market) =>
  request<InstrumentsResponse>(`/api/markets/${market}/instruments`, { auth: false });

/** in-memory instrument catalog cache (10 min) — for pickers/palettes */
const instrumentsCache = new Map<string, { at: number; data: InstrumentsResponse }>();
export const fetchInstrumentsCached = (market: Market): Promise<InstrumentsResponse> => {
  const hit = instrumentsCache.get(market);
  if (hit && Date.now() - hit.at < 600_000) return Promise.resolve(hit.data);
  return fetchInstruments(market).then((data) => {
    instrumentsCache.set(market, { at: Date.now(), data });
    return data;
  });
};

export interface CandlesResponse {
  market: string;
  symbol: string;
  timeframe: string;
  count: number;
  source: string;
  latest_time: number | null;
  server_time: number;
  candles: {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }[];
}

export const fetchCandles = (
  market: Market,
  symbol: string,
  tf: Timeframe,
  limit = 300,
  endTime?: number
) =>
  request<CandlesResponse>(
    `/api/markets/${market}/candles?symbol=${encodeURIComponent(symbol)}&tf=${tf}&limit=${limit}` +
      (endTime != null ? `&end_time=${Math.floor(endTime)}` : ""),
    { auth: false }
  );

export const fetchQuote = (market: Market, symbol: string) =>
  request<Record<string, number | string | boolean>>(
    `/api/markets/${market}/quote?symbol=${encodeURIComponent(symbol)}`,
    { auth: false }
  );

export interface MarketStatusResponse {
  market: string;
  open: boolean;
  description: string;
  next_change_ms: number | null;
  timestamp_ms: number;
}

export const fetchMarketStatus = (market: Market) =>
  request<MarketStatusResponse>(`/api/markets/${market}/status`, { auth: false });

// -------------------------------------------------------------- strategies
export interface StrategiesResponse {
  count: number;
  categories: string[];
  /** ordered strategy keys validated best for the requested market/symbol */
  market_recommended?: string[];
  strategies: {
    key: string;
    name: string;
    category: string;
    description: string;
    timeframes: Timeframe[];
    default_params: Record<string, unknown>;
    recommended: boolean;
    market_recommended: boolean;
  }[];
}

export const fetchStrategies = (market?: string, symbol?: string) => {
  const qs = market
    ? `?market=${encodeURIComponent(market)}${symbol ? `&symbol=${encodeURIComponent(symbol)}` : ""}`
    : "";
  return request<StrategiesResponse>(`/api/strategies${qs}`, { auth: false });
};

// ---------------------------------------------------------------- analysis
export interface AnalyzeRequest {
  market: Market;
  symbol: string;
  strategy: string;
  timeframe: Timeframe;
  params?: Record<string, unknown>;
  htf_timeframes?: Timeframe[];
  existing_position?: "long" | "short" | null;
  include_mtf?: boolean;
  explain?: boolean;
}

export interface AnalyzeResponse {
  signal: Signal & {
    strategy_name: string;
    ai_explanation?: string;
    ai_source?: string;
    context?: Record<string, unknown>;
    last_price?: number | null;
    setup_exists?: boolean;
  };
  timeframe_analysis: {
    timeframe: string;
    trend: string;
    structure: string;
    bias: string;
    notes: string[];
  }[];
  conflicts: string[];
  data_freshness_ms: number;
  market_status: MarketStatusResponse | null;
  generated_at: string;
}

export const runAnalysis = (body: AnalyzeRequest) =>
  request<AnalyzeResponse>(`/api/analyze`, { method: "POST", body });

// --------------------------------------------------------------- backtest
export interface BacktestRequest {
  market: Market;
  symbol: string;
  strategy: string;
  timeframe: Timeframe;
  params?: Record<string, unknown>;
  commission_bps?: number;
  slippage_bps?: number;
  spread_bps?: number;
  risk_per_trade_pct?: number;
  starting_equity?: number;
  bars?: number;
  min_confidence?: number;
  fixed_target_r?: number;
  regime_ema?: number;
}

export const runBacktest = (body: BacktestRequest) =>
  request<BacktestResult>(`/api/backtest`, { method: "POST", body, timeoutMs: 180_000 });

// ---------------------------------------------------------- paper trading
export const fetchPaperAccount = () =>
  request<PaperAccount>(`/api/paper/account`);

export const placePaperOrder = (body: {
  market: Market;
  symbol: string;
  side: "buy" | "sell";
  quantity?: number;
  order_type?: "market" | "limit";
  price?: number;
  stop_loss?: number;
  take_profit?: number;
  risk_pct?: number;
  idempotency_key?: string;
  expires_at?: string;
}) =>
  request<{ order: PaperOrder; account_balance: number }>(`/api/paper/orders`, {
    method: "POST",
    body,
  });

export const closePaperPosition = (id: string) =>
  request<{ order: Record<string, unknown> }>(`/api/paper/positions/${id}/close`, {
    method: "POST",
  });

export const fetchPaperPerformance = () =>
  request<{
    total_trades: number;
    winning_trades: number;
    losing_trades: number;
    win_rate: number;
    profit_factor: number;
    net_realized: number;
    /** oldest-first closes — build an equity curve / today's P&L from these */
    closed_positions: { closed_at: string; realized_pnl: number }[];
  }>(`/api/paper/performance`);

export const resetPaperAccount = () =>
  request<{ status: string; balance: number }>(`/api/paper/reset`, { method: "POST" });

// ----------------------------------------------------------------- signals
export const fetchSignals = (limit = 100) =>
  request<{ count: number; signals: Signal[] }>(`/api/signals?limit=${limit}`);

export const updateSignalStatus = (id: string, status: string) =>
  request(`/api/signals/${id}/status?status=${status}`, { method: "POST" });

export const startMonitor = (body: {
  market: Market;
  symbol: string;
  strategy: string;
  timeframe: Timeframe;
  params?: Record<string, unknown>;
}) =>
  request<{ status: string; key: string }>(`/api/signals/monitor`, {
    method: "POST",
    body,
  });

export const stopMonitor = (key: string) =>
  request<{ status: string }>(`/api/signals/monitor?key=${encodeURIComponent(key)}`, {
    method: "DELETE",
  });

export const fetchMonitors = () =>
  request<{ targets: Record<string, unknown>[] }>(`/api/signals/monitor`);

// ----------------------------------------------------------- notifications
export interface NotificationEvent {
  id: string;
  kind: string;
  title: string;
  body: string;
  created_at: string;
}

export const fetchNotifications = (limit = 50, since?: number) =>
  request<{ count: number; notifications: NotificationEvent[] }>(
    `/api/notifications?limit=${limit}${since ? `&since=${since}` : ""}`
  );

export const saveNotificationSettings = (
  prefs: { kind: string; enabled: boolean; min_confidence?: number }[]
) =>
  request(`/api/notifications/settings`, { method: "POST", body: prefs });

export interface NotificationChannels {
  telegram: { enabled: boolean; chat_id: string; has_token: boolean };
  webhook: { enabled: boolean; url: string };
}

export const fetchNotificationChannels = () =>
  request<NotificationChannels>(`/api/notifications/channels`);

export const saveNotificationChannels = (body: {
  telegram_enabled: boolean;
  telegram_bot_token?: string;
  telegram_chat_id: string;
  webhook_enabled: boolean;
  webhook_url: string;
}) =>
  request<NotificationChannels>(`/api/notifications/channels`, {
    method: "POST",
    body,
  });

export const testNotificationChannels = () =>
  request<{ delivered: string[] }>(`/api/notifications/channels/test`, {
    method: "POST",
  });

// ---------------------------------------------------------------- alerts
export type AlertCondition =
  | "above"
  | "below"
  | "crosses_above"
  | "crosses_below"
  | "pct_change_up"
  | "pct_change_down"
  | "rsi_above"
  | "rsi_below"
  | "macd_bullish"
  | "macd_bearish"
  | "sma_cross_above"
  | "sma_cross_below"
  | "volume_spike";

export interface Alert {
  id: string;
  user_id?: string;
  market: string;
  symbol: string;
  condition: AlertCondition;
  price: number;
  note: string;
  status: "active" | "triggered";
  params?: Record<string, number>;
  cooldown_minutes?: number;
  fire_count?: number;
  last_fired_at?: string;
  created_at: string;
  triggered_at?: string;
  triggered_price?: number;
}

export const fetchAlerts = () =>
  request<{ count: number; alerts: Alert[] }>(`/api/alerts`);

export const createAlert = (body: {
  market: string;
  symbol: string;
  condition: AlertCondition;
  price?: number;
  note?: string;
  params?: Record<string, number>;
  cooldown_minutes?: number;
}) =>
  request<{ id: string; status: string; condition: string }>(`/api/alerts`, {
    method: "POST",
    body,
  });

export const deleteAlert = (id: string) =>
  request<{ deleted: boolean }>(`/api/alerts/${id}`, { method: "DELETE" });

// ---------------------------------------------------------------- activity feed
export interface FeedItem {
  id: string;
  kind: "signal" | "alert" | "paper" | "system";
  market: string;
  symbol: string;
  title: string;
  body: string;
  created_at: string;
}

export const fetchFeed = (limit = 30) =>
  request<{ count: number; feed: FeedItem[] }>(`/api/feed?limit=${limit}`);

// ---------------------------------------------------------------- leaderboard
export interface LeaderboardEntry {
  rank: number;
  user_id: string;
  display_name: string;
  equity: number;
  starting_balance: number;
  roi: number;
  total_trades: number;
  win_rate?: number | null;
  realized_pnl: number;
}

export const fetchLeaderboard = (limit = 20) =>
  request<{ count: number; leaderboard: LeaderboardEntry[] }>(
    `/api/leaderboard?limit=${limit}`
  );

// ---------------------------------------------------------------- achievements
export interface Achievement {
  key: string;
  label: string;
  description: string;
  unlocked: boolean;
  unlocked_at?: number;
}

export const fetchAchievements = () =>
  request<{ unlocked: Achievement[]; new: string[]; streak_days: string[]; streak_count: number }>(
    `/api/achievements`
  );

// ------------------------------------------------------------------ admin
export interface AdminOverview {
  counts: Record<string, number | null>;
  alerts: { active: number; triggered: number };
  monitors_active: number;
  services: Record<string, string | number>;
  access: { open: boolean; allowlist: string[] };
  user: { id: string; email: string | null };
}

export interface AdminUser {
  id: string;
  email: string | null;
  created_at: string | null;
  last_sign_in_at: string | null;
  confirmed: boolean;
  provider: string | null;
}

export interface AdminNotification {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string;
  created_at: string;
}

export const fetchAdminOverview = () => request<AdminOverview>(`/api/admin/overview`);

export const fetchAdminUsers = (page = 1, perPage = 25) =>
  request<{ count: number; page: number; users: AdminUser[] }>(
    `/api/admin/users?page=${page}&per_page=${perPage}`
  );

export const fetchAdminNotifications = (limit = 50) =>
  request<{ count: number; notifications: AdminNotification[] }>(
    `/api/admin/notifications?limit=${limit}`
  );

export const fetchAdminAlerts = (limit = 50) =>
  request<{ count: number; alerts: Alert[] }>(`/api/admin/alerts?limit=${limit}`);

export const fetchAdminActivity = (limit = 50) =>
  request<{ count: number; activity: Record<string, unknown>[] }>(
    `/api/admin/activity?limit=${limit}`
  );

export const sendBroadcast = (body: { title: string; body?: string; kind?: string }) =>
  request<{ delivered: number; requested: number }>(`/api/admin/broadcast`, {
    method: "POST",
    body,
  });

// ---------------------------------------------------------------- health
export const fetchHealth = () =>
  request<{ status: string; services: Record<string, string | number> }>(`/health`, {
    auth: false,
    timeoutMs: 60_000,
  });

export const wsUrl = () => {
  const raw = process.env.NEXT_PUBLIC_WS_URL;
  const base =
    raw && raw.trim().length > 0
      ? raw.trim().replace(/\/+$/, "")
      : "ws://localhost:8000";
  return base + "/ws/market";
};

// --------------------------------------------------------------- screener
export interface PortfolioLegResult {
  market: string;
  symbol: string;
  total_trades: number;
  win_rate: number;
  net_pnl: number;
  net_pnl_pct: number;
  max_drawdown_pct: number;
  sharpe: number;
  sortino: number;
  expectancy: number;
  profit_factor: number;
}

export interface PortfolioBacktestResult {
  mode: string;
  strategy: string;
  timeframe: string;
  legs: PortfolioLegResult[];
  total_trades: number;
  winning_trades: number;
  losing_trades: number;
  win_rate: number;
  net_pnl: number;
  net_pnl_pct: number;
  max_drawdown_pct: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  cagr_pct: number;
  expectancy: number;
  exposure_pct: number;
  profit_factor: number;
  costs_paid: number;
  equity_curve: { time: number; equity: number }[];
}

export const runPortfolioBacktest = (body: {
  legs: { market: Market; symbol: string }[];
  strategy: string;
  timeframe: Timeframe;
  params?: Record<string, unknown>;
  commission_bps?: number;
  slippage_bps?: number;
  spread_bps?: number;
  risk_per_trade_pct?: number;
  starting_equity?: number;
  bars?: number;
}) =>
  request<PortfolioBacktestResult>(`/api/backtest/portfolio`, {
    method: "POST",
    body,
    timeoutMs: 240_000,
  });

export interface ScreenerRow {
  symbol: string;
  display: string;
  last: number;
  open: number;
  high: number;
  low: number;
  change_pct: number | null;
  volume: number;
  time: number;
}

export const fetchScreener = (market: Market, limit = 40) =>
  request<{
    market: string;
    count: number;
    cached: boolean;
    rows: ScreenerRow[];
  }>(`/api/screener?market=${market}&limit=${limit}`, { timeoutMs: 60_000 });

export interface NlScreenSpec {
  market: string;
  min_change_pct: number | null;
  max_change_pct: number | null;
  min_price: number | null;
  max_price: number | null;
  min_volume: number | null;
  range_pos_min: number | null;
  range_pos_max: number | null;
  sort: string;
  desc: boolean;
  limit: number;
  understood: string[];
}

export const fetchNlScreener = (query: string, market?: Market, limit = 50) =>
  request<{
    query: string;
    market: string;
    spec: NlScreenSpec;
    count: number;
    rows: ScreenerRow[];
  }>(`/api/screener/nl`, {
    method: "POST",
    body: { query, market: market ?? null, limit },
    timeoutMs: 120_000,
  });

// ------------------------------------------------------------- intelligence
export interface IntelEvidence {
  claim: string;
  source: string;
  value: unknown;
  as_of?: number;
}

export interface IntelMessage {
  agent: string;
  role: string;
  summary: string;
  evidence: IntelEvidence[];
  requested: string | null;
}

export interface IntelDecision {
  action: "BUY" | "SELL" | "HOLD";
  market: Market;
  instrument: string;
  timeframe: Timeframe;
  regime: string;
  entry_zone: [number, number] | null;
  stop_loss: number | null;
  targets: number[];
  risk_reward: number | null;
  confidence: number;
  confidence_method: string;
  evidence_for: IntelEvidence[];
  evidence_against: IntelEvidence[];
  rationale: string;
  invalidation: string[];
  alternatives: string[];
  source: string;
  goal: string;
  monitor: Record<string, unknown> | null;
  generated_at: number;
}

export interface IntelAnalyzeResponse {
  id: string;
  decision: IntelDecision;
  messages: IntelMessage[];
  regime: string;
  timeframes: string[];
}

export const analyzeIntel = (
  market: Market,
  symbol: string,
  timeframe: Timeframe,
  goal: string
) =>
  request<IntelAnalyzeResponse>(`/api/intel/analyze`, {
    method: "POST",
    body: { market, symbol, timeframe, goal },
    timeoutMs: 240_000,
  });

export interface IntelRun {
  id: string;
  market: string;
  symbol: string;
  timeframe: string;
  goal: string;
  regime: string;
  decision: IntelDecision;
  created_at?: string;
}

export const fetchIntelHistory = (limit = 20) =>
  request<{ count: number; runs: IntelRun[] }>(`/api/intel/history?limit=${limit}`, {
    timeoutMs: 60_000,
  });

export interface IntelAccuracy {
  total: number;
  decided: number;
  wins: number;
  losses: number;
  win_rate: number;
  avg_pnl_pct: number;
  open: number;
  recent: unknown[];
}

export const fetchIntelAccuracy = () =>
  request<IntelAccuracy>(`/api/intel/accuracy`, { timeoutMs: 60_000 });

export interface IntelGuardStatus {
  real_execution_enabled: boolean;
  kill_switch: boolean;
  limits: {
    max_order_notional: number;
    max_open_positions: number;
    max_daily_loss_pct: number;
  };
  audit_tail: unknown[];
}

export const fetchIntelGuard = () =>
  request<IntelGuardStatus>(`/api/intel/guard`, { timeoutMs: 60_000 });

export const executeIntelPaper = (body: {
  market: Market;
  symbol: string;
  side: "buy" | "sell";
  quantity: number;
  price?: number;
  stop_loss?: number;
  take_profit?: number;
}) =>
  request<{ order: unknown; account_balance: number; guard: unknown }>(
    `/api/intel/execute`,
    { method: "POST", body, timeoutMs: 120_000 }
  );

// ---------------------------------------------------------------------- MT5
export interface Mt5Status {
  available: boolean;
  connected: boolean;
  terminal: { name: string; company: string; build: number; path?: string } | null;
  account: {
    login_masked: string;
    server: string;
    currency: string;
    leverage?: number;
    trade_allowed?: boolean;
  } | null;
  last_ok: number | null;
  last_error: string | null;
  hint?: string;
}

export const fetchMt5Status = () =>
  request<Mt5Status>(`/api/mt5/status`, { timeoutMs: 60_000 });

export interface Mt5Instrument {
  symbol: string;
  display: string;
  path: string;
  visible: boolean;
}

export const fetchMt5Instruments = () =>
  request<{ count: number; instruments: Mt5Instrument[] }>(`/api/mt5/instruments`, {
    timeoutMs: 60_000,
  });

export interface Mt5Quote {
  symbol: string;
  bid: number;
  ask: number;
  spread: number;
  time: number;
  digits: number;
  point: number;
}

export const fetchMt5Quote = (symbol: string) =>
  request<Mt5Quote>(`/api/mt5/quote?symbol=${encodeURIComponent(symbol)}`);

export interface Mt5Signal {
  id: string;
  instrument: string;
  timeframe: string;
  direction: "BUY" | "SELL" | "HOLD";
  strategy: string;
  entry_zone: [number, number] | null;
  stop_loss: number | null;
  take_profit: number[];
  risk_reward: number | null;
  reasoning: string;
  confidence: number;
  confidence_method: string;
  regime: string;
  evidence: { claim: string; source: string }[];
  invalidation: string[];
  created_at: number;
  expires_at: number;
  status: string;
  duplicate?: boolean;
  data_quality?: Record<
    string,
    { duplicates: number; missing: number; fresh: boolean; last_age_s: number | null }
  >;
  manual_entry_price?: number | null;
  result_pnl_pct?: number | null;
}

export const analyzeMt5 = (symbol: string, timeframe: string, strategy?: string) =>
  request<Mt5Signal>(`/api/mt5/analyze`, {
    method: "POST",
    body: { symbol, timeframe, strategy: strategy || null },
    timeoutMs: 240_000,
  });

export const fetchMt5Signals = (status?: string) =>
  request<{ count: number; signals: Mt5Signal[] }>(
    `/api/mt5/signals${status ? `?status=${status}` : ""}`
  );

export const markMt5Executed = (id: string, entry_price?: number, note = "") =>
  request<Mt5Signal>(`/api/mt5/signals/${id}/execute`, {
    method: "POST",
    body: { entry_price: entry_price ?? null, note },
  });

export const cancelMt5Signal = (id: string) =>
  request<Mt5Signal>(`/api/mt5/signals/${id}/cancel`, { method: "POST" });

export interface Mt5Trade {
  id: string;
  symbol: string;
  direction: string;
  entry: number;
  exit: number;
  pnl_pct: number;
  exit_reason: string;
  closed_at: number;
}

export const recordMt5Result = (
  id: string,
  entry_price: number,
  exit_price: number,
  exit_reason = "manual"
) =>
  request<Mt5Trade>(`/api/mt5/signals/${id}/result`, {
    method: "POST",
    body: { entry_price, exit_price, exit_reason },
  });

export interface Mt5Performance {
  trades: number;
  wins: number;
  losses: number;
  win_rate: number;
  avg_pnl_pct: number;
  total_pnl_pct: number;
  recent: Mt5Trade[];
}

export const fetchMt5Performance = () =>
  request<Mt5Performance>(`/api/mt5/performance`);
