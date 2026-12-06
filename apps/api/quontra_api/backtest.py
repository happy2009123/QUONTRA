"""Backtesting engine.

Rules enforced to prevent common backtest pitfalls:
  * look-ahead bias: signal at bar i is computed only from candles[0..i] and
    execution happens at the OPEN of bar i+1 (never at bar i's close).
  * no data leakage: stop/target intrabar checks use the bar's high/low
    conservatively — when both stop and target are inside one bar's range,
    the stop is assumed hit first (worst case).
  * realistic costs: commission (bps), slippage (bps) and optional spread.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .marketdata import TIMEFRAME_SECONDS, Candle, MarketDataError, MarketDataService
from .strategies import get_strategy, run_strategy
from .strategies.base import BUY, SELL, StrategyContext


def _regime_allows(
    ema_series: list[float | None], i: int, close: float, direction: str
) -> bool:
    """Optional regime filter: entries only with the EMA trend.

    Empty series (filter off) always allows. No mature EMA yet → skip.
    """
    if not ema_series:
        return True
    ema = ema_series[i]
    if ema is None:
        return False
    return close >= ema if direction == BUY else close <= ema


@dataclass
class Trade:
    entry_time: int
    exit_time: int
    direction: str  # long | short
    entry: float
    exit: float
    pnl: float
    pnl_pct: float
    reason: str
    confidence: int = 0  # signal confidence (0-100) at entry

    def to_dict(self) -> dict[str, Any]:
        return {
            "entry_time": self.entry_time,
            "exit_time": self.exit_time,
            "direction": self.direction,
            "entry": self.entry,
            "exit": self.exit,
            "pnl": round(self.pnl, 6),
            "pnl_pct": round(self.pnl_pct, 6),
            "reason": self.reason,
            "confidence": self.confidence,
        }


@dataclass
class BacktestConfig:
    commission_bps: float = 5.0  # 0.05% per side
    slippage_bps: float = 2.0  # 0.02%
    spread_bps: float = 1.0  # 0.01% (0 for most crypto perps)
    risk_per_trade_pct: float = 1.0  # % of equity risked to the stop
    starting_equity: float = 10_000.0
    max_concurrent: int = 1
    warmup: int = 60  # bars skipped so indicators are mature
    min_confidence: int = 0  # skip entries below this signal confidence (0 = off)
    # optional exit/entry knobs (None = off → structure target / no filter):
    fixed_target_r: float | None = None  # target = entry ± R × stop distance
    regime_ema: int | None = None        # only entries with the EMA trend


@dataclass
class BacktestResult:
    total_trades: int = 0
    winning_trades: int = 0
    losing_trades: int = 0
    win_rate: float = 0.0
    net_pnl: float = 0.0
    net_pnl_pct: float = 0.0
    max_drawdown_pct: float = 0.0
    profit_factor: float = 0.0
    avg_risk_reward: float = 0.0
    trades: list[dict[str, Any]] = field(default_factory=list)
    equity_curve: list[dict[str, Any]] = field(default_factory=list)
    by_timeframe: dict[str, dict[str, Any]] = field(default_factory=dict)
    costs_paid: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "total_trades": self.total_trades,
            "winning_trades": self.winning_trades,
            "losing_trades": self.losing_trades,
            "win_rate": round(self.win_rate, 4),
            "net_pnl": round(self.net_pnl, 4),
            "net_pnl_pct": round(self.net_pnl_pct, 4),
            "max_drawdown_pct": round(self.max_drawdown_pct, 4),
            "profit_factor": round(self.profit_factor, 4),
            "avg_risk_reward": round(self.avg_risk_reward, 4),
            "trades": self.trades,
            "equity_curve": self.equity_curve,
            "by_timeframe": self.by_timeframe,
            "costs_paid": round(self.costs_paid, 4),
        }


class BacktestEngine:
    def __init__(self, market_data: MarketDataService) -> None:
        self.md = market_data

    async def run(
        self,
        market: str,
        symbol: str,
        strategy_key: str,
        timeframe: str,
        params: dict[str, Any] | None = None,
        config: BacktestConfig | None = None,
        candles: list[Candle] | None = None,
        bars: int | None = None,
    ) -> BacktestResult:
        cfg = config or BacktestConfig()
        if timeframe not in TIMEFRAME_SECONDS:
            raise MarketDataError(f"Unsupported timeframe: {timeframe}")
        spec = get_strategy(strategy_key)
        if spec is None:
            raise MarketDataError(f"Unknown strategy: {strategy_key}")
        if candles is None:
            candles = await self.md.candles(
                market, symbol, timeframe, limit=min(max(bars or 2000, 200), 20_000)
            )
        if len(candles) < cfg.warmup + 10:
            raise MarketDataError(
                f"Not enough candles for backtest ({len(candles)} < {cfg.warmup + 10})"
            )

        return self._execute(candles, strategy_key, timeframe, params or {}, cfg)

    def _execute(
        self,
        candles: list[Candle],
        strategy_key: str,
        timeframe: str,
        params: dict[str, Any],
        cfg: BacktestConfig,
    ) -> BacktestResult:
        result = BacktestResult()
        equity = cfg.starting_equity
        peak = equity
        position: dict[str, Any] | None = None
        trades: list[Trade] = []
        cost_total = 0.0

        # equity mark per closed bar (for drawdown/curve)
        equity_curve: list[dict[str, Any]] = []

        # shared append-only window — identical content to candles[:i + 1]
        # every bar, but O(1) growth instead of rebuilding the slice each iteration.
        # Pre-seeded with the warmup prefix so bar i sees the full history.
        window: list[Candle] = list(candles[: cfg.warmup])

        # pre-computed EMA for the optional regime filter (O(n) once)
        ema_series: list[float | None] = []
        if cfg.regime_ema:
            period = cfg.regime_ema
            closes = [c.close for c in candles]
            alpha = 2.0 / (period + 1)
            e = 0.0
            for idx, cl in enumerate(closes):
                if idx < period - 1:
                    ema_series.append(None)
                elif idx == period - 1:
                    e = sum(closes[:period]) / period
                    ema_series.append(e)
                else:
                    e = cl * alpha + e * (1.0 - alpha)
                    ema_series.append(e)

        for i in range(cfg.warmup, len(candles)):
            bar = candles[i]
            window.append(bar)
            prev = candles[i - 1]

            # --- manage open position against this bar's range (conservative) ---
            if position is not None:
                exit_price: float | None = None
                reason = ""
                if position["side"] == "long":
                    if bar.low <= position["stop"]:
                        exit_price, reason = position["stop"], "stop_loss"
                    elif bar.high >= position["target"]:
                        exit_price, reason = position["target"], "target"
                    elif params.get("exit_on_structure_flip") and bar.close < position["stop"]:
                        exit_price, reason = bar.close, "stop_loss"
                else:
                    if bar.high >= position["stop"]:
                        exit_price, reason = position["stop"], "stop_loss"
                    elif bar.low <= position["target"]:
                        exit_price, reason = position["target"], "target"
                    elif params.get("exit_on_structure_flip") and bar.close > position["stop"]:
                        exit_price, reason = bar.close, "stop_loss"

                if exit_price is not None:
                    slip = exit_price * cfg.slippage_bps / 10_000
                    if position["side"] == "short":
                        exit_price += slip
                    else:
                        exit_price -= slip
                    cost = abs(exit_price) * cfg.commission_bps / 10_000 * position["qty"]
                    cost_total += cost
                    gross = (
                        (exit_price - position["entry"]) * position["qty"]
                        if position["side"] == "long"
                        else (position["entry"] - exit_price) * position["qty"]
                    )
                    pnl = gross - cost
                    equity += pnl
                    trades.append(
                        Trade(
                            entry_time=position["entry_time"],
                            exit_time=bar.time,
                            direction=position["side"],
                            entry=position["entry"],
                            exit=exit_price,
                            pnl=pnl,
                            pnl_pct=pnl / position["notional"] if position["notional"] else 0,
                            reason=reason,
                            confidence=position.get("confidence", 0),
                        )
                    )
                    position = None

            # --- generate signal from history strictly up to bar i ---
            # `sr` is consumed exclusively by the entry block below, so while a
            # position is open the strategy evaluation is skipped entirely —
            # semantics-identical (the result was discarded), far cheaper.
            if position is None:
                ctx = StrategyContext(
                    candles=window,
                    timeframe=timeframe,
                    symbol="bt",
                    market="crypto",
                    params=params,
                    existing_position=position["side"] if position else None,
                    last_price=bar.close,
                )
                sr = run_strategy(strategy_key, ctx)

                # --- execute at NEXT bar open (no look-ahead) ---
                if sr.direction in (BUY, SELL) and sr.entry is not None \
                        and sr.stop_loss is not None and sr.targets \
                        and sr.confidence >= cfg.min_confidence \
                        and _regime_allows(ema_series, i, bar.close, sr.direction):
                    if i + 1 < len(candles):
                        open_bar = candles[i + 1]
                        side = "long" if sr.direction == BUY else "short"
                        # entry price = next open with slippage + half-spread
                        entry = open_bar.open
                        slip = entry * (cfg.slippage_bps + cfg.spread_bps / 2) / 10_000
                        entry = entry + slip if side == "long" else entry - slip
                        stop = sr.stop_loss if sr.direction == BUY else sr.stop_loss
                        risk_per_unit = abs(entry - stop)
                        if risk_per_unit <= 0:
                            continue
                        risk_amount = equity * cfg.risk_per_trade_pct / 100
                        qty = risk_amount / risk_per_unit
                        notional = qty * entry
                        if notional > equity * 5:  # leverage guard
                            qty = (equity * 5) / entry
                            notional = qty * entry
                        open_cost = notional * cfg.commission_bps / 10_000
                        cost_total += open_cost
                        target = sr.targets[0]
                        if cfg.fixed_target_r is not None:
                            dist = risk_per_unit * cfg.fixed_target_r
                            target = (
                                entry + dist if side == "long" else entry - dist
                            )
                        position = {
                            "side": side,
                            "entry": entry,
                            "stop": stop,
                            "target": target,
                            "qty": qty,
                            "notional": notional,
                            "entry_time": open_bar.time,
                            "signal_index": i,
                            "confidence": sr.confidence,
                        }

            # track equity curve (mark-to-market on close)
            mtm = equity
            if position is not None:
                if position["side"] == "long":
                    mtm += (bar.close - position["entry"]) * position["qty"]
                else:
                    mtm += (position["entry"] - bar.close) * position["qty"]
            peak = max(peak, mtm)
            equity_curve.append({"time": bar.time, "equity": round(mtm, 4)})

        # force-close at series end (realistic: cannot hold beyond data)
        if position is not None:
            last = candles[-1]
            exit_price = last.close
            slip = exit_price * cfg.slippage_bps / 10_000
            exit_price = exit_price - slip if position["side"] == "long" else exit_price + slip
            cost = abs(exit_price) * cfg.commission_bps / 10_000 * position["qty"]
            cost_total += cost
            gross = (
                (exit_price - position["entry"]) * position["qty"]
                if position["side"] == "long"
                else (position["entry"] - exit_price) * position["qty"]
            )
            equity += gross - cost
            trades.append(
                Trade(
                    entry_time=position["entry_time"],
                    exit_time=last.time,
                    direction=position["side"],
                    entry=position["entry"],
                    exit=exit_price,
                    pnl=gross - cost,
                    pnl_pct=(gross - cost) / position["notional"],
                    reason="end_of_data",
                    confidence=position.get("confidence", 0),
                )
            )

        # --- stats ---
        wins = [t for t in trades if t.pnl > 0]
        losses = [t for t in trades if t.pnl <= 0]
        gross_win = sum(t.pnl for t in wins)
        gross_loss = abs(sum(t.pnl for t in losses))
        max_dd = 0.0
        peak = cfg.starting_equity
        for pt in equity_curve:
            peak = max(peak, pt["equity"])
            if peak > 0:
                dd = (peak - pt["equity"]) / peak * 100
                max_dd = max(max_dd, dd)

        avg_rrs = []
        for t in trades:
            risk = abs(t.entry - t.exit) if t.pnl <= 0 else None
            # realized R multiple approximated from pnl vs 1% equity risk
            avg_rrs.append(t.pnl / (cfg.starting_equity * cfg.risk_per_trade_pct / 100))

        result.total_trades = len(trades)
        result.winning_trades = len(wins)
        result.losing_trades = len(losses)
        result.win_rate = len(wins) / len(trades) if trades else 0.0
        result.net_pnl = equity - cfg.starting_equity
        result.net_pnl_pct = result.net_pnl / cfg.starting_equity * 100
        result.max_drawdown_pct = max_dd
        result.profit_factor = (
            gross_win / gross_loss if gross_loss > 0 else (float("inf") if gross_win > 0 else 0.0)
        )
        if result.profit_factor == float("inf"):
            result.profit_factor = 999.0
        result.avg_risk_reward = (
            sum(avg_rrs) / len(avg_rrs) if avg_rrs else 0.0
        )
        result.trades = [t.to_dict() for t in trades]
        result.equity_curve = equity_curve
        result.costs_paid = cost_total
        result.by_timeframe = {
            timeframe: {
                "trades": len(trades),
                "win_rate": round(result.win_rate, 4),
                "pnl": round(result.net_pnl, 4),
            }
        }
        return result
