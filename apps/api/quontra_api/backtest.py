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

import asyncio
from dataclasses import dataclass, field, replace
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


SECONDS_PER_YEAR = 31_536_000


def bars_per_year(timeframe: str) -> float:
    return SECONDS_PER_YEAR / TIMEFRAME_SECONDS[timeframe]


def equity_metrics(
    equity_curve: list[dict[str, Any]],
    starting_equity: float,
    per_year: float,
) -> dict[str, float]:
    """Risk metrics from a per-bar equity curve.

    Returns sharpe (rf=0, annualized), sortino, calmar, cagr_pct and
    max_drawdown_pct. All guards return 0.0 on degenerate input.
    """
    out = {
        "sharpe": 0.0,
        "sortino": 0.0,
        "calmar": 0.0,
        "cagr_pct": 0.0,
        "max_drawdown_pct": 0.0,
    }
    if not equity_curve or starting_equity <= 0 or per_year <= 0:
        return out
    eqs = [float(pt["equity"]) for pt in equity_curve]
    rets: list[float] = []
    for prev, cur in zip(eqs, eqs[1:]):
        if prev > 0:
            rets.append(cur / prev - 1.0)
    if len(rets) >= 2:
        n = len(rets)
        mean = sum(rets) / n
        std = (sum((r - mean) ** 2 for r in rets) / n) ** 0.5
        if std > 1e-12:
            out["sharpe"] = mean / std * per_year**0.5
        downside = (sum(min(r, 0.0) ** 2 for r in rets) / n) ** 0.5
        if downside > 1e-12:
            out["sortino"] = mean / downside * per_year**0.5
    peak = starting_equity
    for v in eqs:
        peak = max(peak, v)
        if peak > 0:
            out["max_drawdown_pct"] = max(out["max_drawdown_pct"], (peak - v) / peak * 100)
    final = eqs[-1]
    years = len(eqs) / per_year
    if years > 0 and final > 0:
        out["cagr_pct"] = ((final / starting_equity) ** (1.0 / years) - 1.0) * 100
    if out["max_drawdown_pct"] > 1e-9:
        out["calmar"] = out["cagr_pct"] / out["max_drawdown_pct"]
    out["sharpe"] = max(min(out["sharpe"], 999.0), -999.0)
    out["sortino"] = max(min(out["sortino"], 999.0), -999.0)
    out["calmar"] = max(min(out["calmar"], 999.0), -999.0)
    return out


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
    sharpe: float = 0.0
    sortino: float = 0.0
    calmar: float = 0.0
    cagr_pct: float = 0.0
    expectancy: float = 0.0
    exposure_pct: float = 0.0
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
            "sharpe": round(self.sharpe, 4),
            "sortino": round(self.sortino, 4),
            "calmar": round(self.calmar, 4),
            "cagr_pct": round(self.cagr_pct, 4),
            "expectancy": round(self.expectancy, 4),
            "exposure_pct": round(self.exposure_pct, 4),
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

    async def run_on_candles(
        self,
        candles: list[Candle],
        strategy_key: str,
        timeframe: str,
        params: dict[str, Any] | None = None,
        config: BacktestConfig | None = None,
    ) -> BacktestResult:
        """Backtest a strategy on caller-provided candles (no market-data fetch).

        Used by integrations that own their data source (e.g. the MT5 broker
        bridge) while reusing the exact same execution/statistics engine.
        """
        cfg = config or BacktestConfig()
        if timeframe not in TIMEFRAME_SECONDS:
            raise MarketDataError(f"Unsupported timeframe: {timeframe}")
        if get_strategy(strategy_key) is None:
            raise MarketDataError(f"Unknown strategy: {strategy_key}")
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
        bars_in_market = 0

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
            had_position = position is not None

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

            # exposure: in-market at bar start, or held through this bar
            # (a position opened from this bar's signal fills at the NEXT
            # open, so signal_index == i does not count this bar)
            if had_position or (
                position is not None and position.get("signal_index", i) < i
            ):
                bars_in_market += 1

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
        metrics = equity_metrics(equity_curve, cfg.starting_equity, bars_per_year(timeframe))
        result.sharpe = metrics["sharpe"]
        result.sortino = metrics["sortino"]
        result.calmar = metrics["calmar"]
        result.cagr_pct = metrics["cagr_pct"]
        result.expectancy = result.net_pnl / len(trades) if trades else 0.0
        total_bars = len(candles) - cfg.warmup
        result.exposure_pct = bars_in_market / total_bars * 100 if total_bars > 0 else 0.0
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


def _merge_equity_curves(
    curves: list[list[dict[str, Any]]], starts: list[float]
) -> list[dict[str, Any]]:
    """Combine per-leg equity curves on the union of timestamps (ffill)."""
    times = sorted({pt["time"] for curve in curves for pt in curve})
    idx = [0] * len(curves)
    last = list(starts)
    merged: list[dict[str, Any]] = []
    for t in times:
        for j, curve in enumerate(curves):
            while idx[j] < len(curve) and curve[idx[j]]["time"] <= t:
                last[j] = float(curve[idx[j]]["equity"])
                idx[j] += 1
        merged.append({"time": t, "equity": round(sum(last), 4)})
    return merged


async def run_portfolio(
    engine: BacktestEngine,
    legs: list[dict[str, str]],
    strategy_key: str,
    timeframe: str,
    params: dict[str, Any] | None = None,
    config: BacktestConfig | None = None,
    bars: int | None = None,
) -> dict[str, Any]:
    """Multi-symbol backtest: each leg runs the full engine on its own slice
    of the starting equity (equal weight), then curves are merged into one
    portfolio equity curve with aggregate risk metrics.

    Raises MarketDataError (incl. DataNotConfigured) when the strategy or
    timeframe is invalid — per-leg data errors propagate as MarketDataError
    with the failing symbol in the message.
    """
    cfg = config or BacktestConfig()
    if timeframe not in TIMEFRAME_SECONDS:
        raise MarketDataError(f"Unsupported timeframe: {timeframe}")
    if get_strategy(strategy_key) is None:
        raise MarketDataError(f"Unknown strategy: {strategy_key}")
    if not legs:
        raise MarketDataError("portfolio requires at least one symbol")
    n = len(legs)
    leg_cfg = replace(cfg, starting_equity=cfg.starting_equity / n)

    async def _one(leg: dict[str, str]) -> tuple[dict[str, str], BacktestResult | None, Exception | None]:
        try:
            res = await engine.run(
                leg["market"],
                leg["symbol"],
                strategy_key,
                timeframe,
                params or {},
                leg_cfg,
                bars=bars,
            )
            return leg, res, None
        except Exception as exc:  # noqa: BLE001 - collected for the route
            return leg, None, exc

    outcomes = await asyncio.gather(*(_one(leg) for leg in legs))
    errors = [(leg, exc) for leg, res, exc in outcomes if exc is not None]
    if errors:
        failed = ", ".join(f"{leg.get('symbol')}: {exc}" for leg, exc in errors)
        first = errors[0][1]
        if isinstance(first, MarketDataError):
            raise MarketDataError(failed)
        raise first

    results = [(leg, res) for leg, res, exc in outcomes if res is not None]
    leg_cfg_dicts: list[dict[str, Any]] = []
    curves: list[list[dict[str, Any]]] = []
    starts: list[float] = []
    gross_win = 0.0
    gross_loss = 0.0
    total_trades = 0
    wins = 0
    costs = 0.0
    exposure_sum = 0.0
    for leg, res in results:
        d = res.to_dict()
        d.pop("trades", None)
        d.pop("equity_curve", None)
        d.pop("by_timeframe", None)
        d["market"] = leg["market"]
        d["symbol"] = leg["symbol"]
        leg_cfg_dicts.append(d)
        curves.append(res.equity_curve)
        starts.append(leg_cfg.starting_equity)
        total_trades += res.total_trades
        wins += res.winning_trades
        costs += res.costs_paid
        exposure_sum += res.exposure_pct
        for t in res.trades:
            if t["pnl"] > 0:
                gross_win += t["pnl"]
            else:
                gross_loss += abs(t["pnl"])

    combined = _merge_equity_curves(curves, starts)
    per_year = bars_per_year(timeframe)
    metrics = equity_metrics(combined, cfg.starting_equity, per_year)
    net_pnl = sum(d["net_pnl"] for d in leg_cfg_dicts)
    return {
        "mode": "portfolio",
        "strategy": strategy_key,
        "timeframe": timeframe,
        "legs": leg_cfg_dicts,
        "total_trades": total_trades,
        "winning_trades": wins,
        "losing_trades": total_trades - wins,
        "win_rate": round(wins / total_trades, 4) if total_trades else 0.0,
        "net_pnl": round(net_pnl, 4),
        "net_pnl_pct": round(net_pnl / cfg.starting_equity * 100, 4)
        if cfg.starting_equity
        else 0.0,
        "max_drawdown_pct": round(metrics["max_drawdown_pct"], 4),
        "sharpe": round(metrics["sharpe"], 4),
        "sortino": round(metrics["sortino"], 4),
        "calmar": round(metrics["calmar"], 4),
        "cagr_pct": round(metrics["cagr_pct"], 4),
        "expectancy": round(net_pnl / total_trades, 4) if total_trades else 0.0,
        "exposure_pct": round(exposure_sum / n, 4),
        "profit_factor": round(
            gross_win / gross_loss if gross_loss > 0 else (999.0 if gross_win > 0 else 0.0),
            4,
        ),
        "costs_paid": round(costs, 4),
        "equity_curve": combined,
        "by_timeframe": {},
    }
