export type Market = "crypto" | "india" | "forex" | "indices";

export type Timeframe =
  | "1m"
  | "3m"
  | "5m"
  | "15m"
  | "30m"
  | "1h"
  | "2h"
  | "4h"
  | "1D"
  | "1W";

export const TIMEFRAMES: Timeframe[] = [
  "1m",
  "3m",
  "5m",
  "15m",
  "30m",
  "1h",
  "2h",
  "4h",
  "1D",
  "1W",
];

export interface Candle {
  time: number; // unix seconds (open time)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Instrument {
  symbol: string; // exchange-native format e.g. xyz:XYZ100, NIFTY, EUR/USD
  display: string;
  market: Market;
  tickSize?: number;
  contractSize?: number;
  currency?: string;
  metadata?: Record<string, unknown>;
}

export interface Quote {
  symbol: string;
  market: Market;
  bid: number;
  ask: number;
  last: number;
  change24h?: number;
  volume24h?: number;
  spread?: number;
  timestamp: number;
  stale?: boolean;
}

export type SignalDirection = "BUY" | "SELL" | "HOLD" | "NO TRADE";

export interface Signal {
  id: string;
  user_id?: string;
  instrument: string;
  market: Market;
  strategy: string;
  // history rows from the DB use different field names
  symbol?: string;
  strategy_key?: string;
  strategy_name?: string;
  direction: SignalDirection;
  entry: number | null;
  stop_loss: number | null;
  targets: number[];
  risk_reward: number | null;
  confidence: number; // 0-100, derived from measurable conditions
  timeframe: Timeframe;
  created_at: string;
  explanation: string;
  invalidation: string;
  conditions_met: string[];
  conditions_failed: string[];
  status: "active" | "triggered" | "invalidated" | "expired";
}

export interface StrategyConfig {
  id: string;
  name: string;
  category: string;
  description: string;
  timeframes: Timeframe[];
  params: Record<string, number | string | boolean>;
}

export interface TimeframeAnalysis {
  timeframe: Timeframe;
  trend: "bullish" | "bearish" | "neutral";
  structure: string;
  bias: "long" | "short" | "none";
  notes: string[];
}

export interface AnalysisResult {
  instrument: string;
  market: Market;
  strategy: string;
  signal: Signal;
  timeframe_analysis: TimeframeAnalysis[];
  conflicts: string[];
  data_freshness_ms: number;
  generated_at: string;
}

export interface BacktestTrade {
  entry_time: number;
  exit_time: number;
  direction: "long" | "short";
  entry: number;
  exit: number;
  pnl: number;
  pnl_pct: number;
  reason: string;
}

export interface BacktestResult {
  total_trades: number;
  winning_trades: number;
  losing_trades: number;
  win_rate: number;
  net_pnl: number;
  net_pnl_pct: number;
  max_drawdown_pct: number;
  profit_factor: number;
  avg_risk_reward: number;
  sharpe: number;
  sortino: number;
  calmar: number;
  cagr_pct: number;
  expectancy: number;
  exposure_pct: number;
  costs_paid: number;
  trades: BacktestTrade[];
  equity_curve: { time: number; equity: number }[];
  by_timeframe: Record<string, { trades: number; win_rate: number; pnl: number }>;
}

export interface PaperPosition {
  id: string;
  symbol: string;
  market: Market;
  side: "long" | "short";
  quantity: number;
  entry_price: number;
  current_price: number;
  stop_loss: number | null;
  take_profit: number | null;
  unrealized_pnl: number;
  opened_at: string;
  margin_held?: number;
  commission_paid?: number;
}

export interface PaperOrder {
  id: string;
  symbol: string;
  market: Market;
  side: "buy" | "sell";
  type: "market" | "limit";
  quantity: number;
  price: number | null;
  status: "filled" | "open" | "pending" | "expired" | "rejected";
  created_at: string;
  reason?: string;
  commission?: number;
  slippage_applied?: number;
  expires_at?: string | null;
}

export interface PaperAccount {
  balance: number;
  starting_balance: number;
  equity: number;
  open_positions: PaperPosition[];
  orders: PaperOrder[];
  realized_pnl: number;
  margin_used?: number;
  available_balance?: number;
  commission_bps?: number;
  slippage_bps?: number;
}
