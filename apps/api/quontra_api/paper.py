"""Paper trading engine.

- Virtual balances are strictly separated from anything real.
- All executions use real market prices (no simulated prices).
- Idempotency keys prevent duplicate order execution.
- Position sizing: risk-based sizing (risk % of equity to the stop) when a stop
  is provided, otherwise quantity is specified explicitly.
- Realism: fills apply slippage (market orders) and commission (all fills),
  margin is held per position (5x cap on crypto, 1x elsewhere), limit orders
  rest until the market crosses them (or they expire), and SL/TP exits are
  detected by check_exits()/check_open_orders().
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Awaitable

from .marketdata import Market, MarketDataError, MarketDataService

PositionRepository = Callable[..., Awaitable[None]]


@dataclass
class PaperOrderResult:
    ok: bool
    order: dict[str, Any] = field(default_factory=dict)
    error: str = ""


class PaperTradingEngine:
    def __init__(
        self,
        market_data: MarketDataService,
        starting_balance: float = 100_000.0,
        commission_bps: float = 10.0,
        slippage_bps: float = 5.0,
    ):
        self.md = market_data
        self.starting_balance = starting_balance
        self.commission_bps = max(0.0, float(commission_bps))
        self.slippage_bps = max(0.0, float(slippage_bps))

    # ------------------------------------------------------------ realism
    def commission(self, notional: float) -> float:
        """Round-trip entry/exit commission in account currency."""
        return round(abs(notional) * self.commission_bps / 10_000.0, 6)

    def fill_price(self, quote: float, side: str) -> float:
        """Slippage-adjusted execution price: buys pay up, sells receive less."""
        slip = self.slippage_bps / 10_000.0
        px = quote * (1 + slip) if side == "buy" else quote * (1 - slip)
        return round(px, 10)

    @staticmethod
    def leverage_for(market: str) -> float:
        return 5.0 if market == "crypto" else 1.0

    def margin_required(self, market: str, notional: float) -> float:
        return round(abs(notional) / self.leverage_for(market), 6)

    @staticmethod
    def position_margin(position: dict[str, Any]) -> float:
        """Margin currently held by an open position (legacy rows compute it)."""
        m = position.get("margin_held")
        if m is not None:
            return float(m)
        notional = float(position.get("quantity") or 0) * float(
            position.get("entry_price") or 0
        )
        return notional / (5.0 if position.get("market") == "crypto" else 1.0)

    @classmethod
    def held_margin(cls, positions: list[dict[str, Any]]) -> float:
        return sum(
            cls.position_margin(p)
            for p in positions
            if not p.get("closed_at") and float(p.get("quantity") or 0) > 0
        )

    async def open_account(self, user_id: str) -> dict[str, Any]:
        return {
            "user_id": user_id,
            "balance": self.starting_balance,
            "starting_balance": self.starting_balance,
            "realized_pnl": 0.0,
        }

    async def quote_price(self, market: str, symbol: str) -> float:
        q = await self.md.quote(market, symbol)
        if q.last <= 0:
            raise MarketDataError("Invalid price for paper execution")
        if q.stale:
            raise MarketDataError("Refusing to fill paper order on stale quote")
        return q.last

    def size_position(
        self,
        equity: float,
        entry: float,
        stop: float,
        risk_pct: float,
        quantity: float | None = None,
    ) -> tuple[float, str]:
        """Returns (quantity, sizing_mode)."""
        if quantity and quantity > 0:
            return round(quantity, 8), "explicit"
        if stop and entry and abs(entry - stop) > 0:
            risk_amount = equity * (risk_pct / 100.0)
            qty = risk_amount / abs(entry - stop)
            return round(qty, 8), f"risk_{risk_pct}pct"
        raise ValueError("Provide quantity or a valid stop loss for risk sizing")

    async def place_order(
        self,
        *,
        user_id: str,
        market: str,
        symbol: str,
        side: str,  # buy | sell
        quantity: float | None = None,
        order_type: str = "market",
        price: float | None = None,
        stop_loss: float | None = None,
        take_profit: float | None = None,
        risk_pct: float = 1.0,
        account_balance: float,
        open_positions: list[dict[str, Any]],
        idempotency_key: str,
        existing_keys: set[str],
        expires_at: str | None = None,
    ) -> PaperOrderResult:
        # idempotency: never double-execute the same logical order
        if idempotency_key in existing_keys:
            return PaperOrderResult(
                ok=False,
                error="Duplicate order rejected (idempotency key already used)",
            )

        if side not in ("buy", "sell"):
            return PaperOrderResult(ok=False, error="side must be buy|sell")
        if market not in ("crypto", "india", "forex", "indices"):
            return PaperOrderResult(ok=False, error="invalid market")
        if order_type not in ("market", "limit"):
            return PaperOrderResult(ok=False, error="order_type must be market|limit")

        limit_price: float | None = None
        if order_type == "limit":
            if price is None or float(price) <= 0:
                return PaperOrderResult(
                    ok=False, error="limit orders require a positive price"
                )
            limit_price = float(price)

        try:
            quote = await self.quote_price(market, symbol)
        except (MarketDataError, ValueError) as exc:
            return PaperOrderResult(ok=False, error=str(exc))

        # market orders fill at the slippaged quote; limit orders fill at the
        # limit price only once the market crosses it — otherwise they rest.
        if limit_price is not None:
            marketable = (
                (side == "buy" and quote <= limit_price)
                or (side == "sell" and quote >= limit_price)
            )
            exec_price = limit_price
            slippage_applied = 0.0
        else:
            marketable = True
            exec_price = self.fill_price(quote, side)
            slippage_applied = abs(exec_price - quote)
        if exec_price is None or exec_price <= 0:
            return PaperOrderResult(ok=False, error="invalid price")

        # closing: a sell reduces/closes a long, a buy closes a short (the
        # position side being reduced must match apply_fill's convention).
        closing_side = "long" if side == "sell" else "short"
        matching = [
            p
            for p in open_positions
            if p["symbol"] == symbol
            and p["side"] == closing_side
            and not p.get("closed_at")
        ]

        qty = quantity
        sizing_mode = "explicit"
        if matching:
            # partial/full close of existing position — never balance-capped:
            # closing must always be possible, margin is released on exit.
            open_qty = sum(float(p["quantity"]) for p in matching)
            qty = min(qty or open_qty, open_qty)
        else:
            try:
                qty, sizing_mode = self.size_position(
                    account_balance, exec_price, stop_loss or 0, risk_pct, quantity
                )
            except ValueError as exc:
                return PaperOrderResult(ok=False, error=str(exc))
            notional = qty * exec_price
            if notional > account_balance * 5:
                return PaperOrderResult(
                    ok=False,
                    error="Position notional exceeds 5× equity leverage cap",
                )
            margin = self.margin_required(market, notional)
            available = account_balance - self.held_margin(open_positions)
            if margin > available + 1e-9:
                return PaperOrderResult(
                    ok=False,
                    error="Insufficient available margin for paper position",
                )

        if qty is None or qty <= 0:
            return PaperOrderResult(ok=False, error="computed quantity must be > 0")

        filled = marketable
        order = {
            "id": str(uuid.uuid4()),
            "user_id": user_id,
            "idempotency_key": idempotency_key,
            "market": market,
            "symbol": symbol,
            "side": side,
            "type": order_type,
            "quantity": round(float(qty), 8),
            "price": exec_price,
            "status": "filled" if filled else "open",
            "sizing_mode": sizing_mode,
            "stop_loss": stop_loss,
            "take_profit": take_profit,
            "commission": self.commission(qty * exec_price) if filled else 0.0,
            "slippage_applied": round(slippage_applied, 10),
            "expires_at": expires_at,
            "margin_held": (
                self.margin_required(market, qty * exec_price)
                if filled and not matching
                else 0.0
            ),
        }
        return PaperOrderResult(ok=True, order=order)

    def apply_fill(
        self,
        *,
        account: dict[str, Any],
        order: dict[str, Any],
        positions: list[dict[str, Any]],
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        """Mutates account/positions for a filled order. Returns updated copies.

        Commission is charged on every fill: entry fees are deducted from the
        balance at open, exit fees at close, and each position's realized P&L
        is net of its allocated entry+exit fee share.
        """
        balance = float(account["balance"])
        realized = float(account.get("realized_pnl", 0))
        side = order["side"]
        qty = float(order["quantity"])
        px = float(order["price"])
        symbol = order["symbol"]
        commission = float(order.get("commission") or 0)

        open_longs = [
            p
            for p in positions
            if p["symbol"] == symbol
            and p["side"] == "long"
            and not p.get("closed_at")
        ]
        open_shorts = [
            p
            for p in positions
            if p["symbol"] == symbol
            and p["side"] == "short"
            and not p.get("closed_at")
        ]
        closing = open_longs if side == "sell" else open_shorts

        if closing:
            # reduce/close earliest position first (FIFO)
            remaining = qty
            for p in closing:
                if remaining <= 0:
                    break
                p_qty = float(p["quantity"])
                if p_qty <= 0:
                    continue
                close_qty = min(remaining, p_qty)
                if p["side"] == "long":
                    pnl = (px - float(p["entry_price"])) * close_qty
                else:
                    pnl = (float(p["entry_price"]) - px) * close_qty
                # allocate this fill's commission across the closed chunks
                exit_comm = commission * (close_qty / qty) if qty > 0 else 0.0
                entry_comm = (
                    float(p.get("commission_paid") or 0) * (close_qty / p_qty)
                )
                net = pnl - exit_comm - entry_comm
                realized += net
                balance += pnl - exit_comm  # entry fee was already charged at open
                p["commission_paid"] = round(
                    float(p.get("commission_paid") or 0) - entry_comm, 6
                )
                margin = self.position_margin(p)
                if remaining >= p_qty - 1e-12:
                    p["closed_at"] = order.get("created_at")
                    p["exit_price"] = px
                    p["realized_pnl"] = round(net, 6)
                    p["quantity"] = 0
                    p["margin_held"] = 0
                    p["commission_paid"] = 0
                else:
                    p["quantity"] = round(p_qty - close_qty, 8)
                    p["margin_held"] = round(margin * (1 - close_qty / p_qty), 6)
                remaining -= close_qty
            positions = [p for p in positions if float(p.get("quantity", 0)) > 0]
        else:
            # open new position: hold margin and charge the entry commission
            notional = qty * px
            margin = self.margin_required(order.get("market") or "", notional)
            held = self.held_margin(positions)
            if margin > balance - held + 1e-9:
                raise ValueError("Insufficient available margin")
            balance -= commission
            positions.append(
                {
                    "id": str(uuid.uuid4()),
                    "user_id": account["user_id"],
                    "market": order["market"],
                    "symbol": symbol,
                    "side": "long" if side == "buy" else "short",
                    "quantity": round(qty, 8),
                    "entry_price": px,
                    "current_price": px,
                    "stop_loss": order.get("stop_loss"),
                    "take_profit": order.get("take_profit"),
                    "opened_at": order.get("created_at"),
                    "closed_at": None,
                    "margin_held": margin,
                    "commission_paid": round(commission, 6),
                }
            )

        updated_account = {
            **account,
            "balance": round(balance, 6),
            "realized_pnl": round(realized, 6),
        }
        return updated_account, positions

    async def check_exits(
        self, positions: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        """Return list of positions whose SL/TP are hit at current real prices."""
        triggered: list[dict[str, Any]] = []
        for p in positions:
            if p.get("closed_at"):
                continue
            try:
                px = await self.quote_price(p["market"], p["symbol"])
            except MarketDataError:
                continue
            sl, tp = p.get("stop_loss"), p.get("take_profit")
            hit = False
            reason = ""
            if p["side"] == "long":
                if sl and px <= float(sl):
                    hit = True
                    reason = "stop_loss"
                elif tp and px >= float(tp):
                    hit = True
                    reason = "take_profit"
            else:
                if sl and px >= float(sl):
                    hit = True
                    reason = "stop_loss"
                elif tp and px <= float(tp):
                    hit = True
                    reason = "take_profit"
            if hit:
                triggered.append({**p, "exit_reason": reason, "exit_price": px})
        return triggered

    async def check_open_orders(
        self, orders: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        """Resolve resting limit orders: fill once crossed, expire when due.

        Returns rows tagged with action="fill" (with fill_price = limit price)
        or action="expire".
        """
        now = datetime.now(timezone.utc)
        results: list[dict[str, Any]] = []
        for o in orders:
            if o.get("status") not in ("open", "pending"):
                continue
            if o.get("type") != "limit":
                continue
            exp = o.get("expires_at")
            if exp:
                try:
                    exp_dt = datetime.fromisoformat(str(exp).replace("Z", "+00:00"))
                    if exp_dt.tzinfo is None:
                        exp_dt = exp_dt.replace(tzinfo=timezone.utc)
                    if now >= exp_dt:
                        results.append({**o, "action": "expire"})
                        continue
                except ValueError:
                    pass  # unparseable expiry → treat as GTC
            limit = float(o.get("price") or 0)
            if limit <= 0:
                continue
            try:
                quote = await self.quote_price(str(o["market"]), str(o["symbol"]))
            except MarketDataError:
                continue  # provider hiccup — retry next tick
            if (o["side"] == "buy" and quote <= limit) or (
                o["side"] == "sell" and quote >= limit
            ):
                results.append({**o, "action": "fill", "fill_price": limit})
        return results

    def unrealized(self, position: dict[str, Any], current_price: float) -> float:
        qty = float(position["quantity"])
        entry = float(position["entry_price"])
        if position["side"] == "long":
            return (current_price - entry) * qty
        return (entry - current_price) * qty

    def performance(self, closed_positions: list[dict[str, Any]]) -> dict[str, Any]:
        wins = [p for p in closed_positions if float(p.get("realized_pnl") or 0) > 0]
        losses = [p for p in closed_positions if float(p.get("realized_pnl") or 0) <= 0]
        gross_win = sum(float(p["realized_pnl"]) for p in wins)
        gross_loss = abs(sum(float(p["realized_pnl"]) for p in losses))
        total = len(closed_positions)
        return {
            "total_trades": total,
            "winning_trades": len(wins),
            "losing_trades": len(losses),
            "win_rate": round(len(wins) / total, 4) if total else 0.0,
            "gross_profit": round(gross_win, 4),
            "gross_loss": round(gross_loss, 4),
            "profit_factor": round(gross_win / gross_loss, 4) if gross_loss > 0 else 0.0,
            "net_realized": round(
                sum(float(p.get("realized_pnl") or 0) for p in closed_positions), 4
            ),
        }
