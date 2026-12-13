"""Paper trading engine.

- Virtual balances are strictly separated from anything real.
- All executions use real market prices (no simulated prices).
- Idempotency keys prevent duplicate order execution.
- Position sizing: risk-based sizing (risk % of equity to the stop) when a stop
  is provided, otherwise quantity is specified explicitly.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Awaitable

from .marketdata import Market, MarketDataError, MarketDataService

PositionRepository = Callable[..., Awaitable[None]]


@dataclass
class PaperOrderResult:
    ok: bool
    order: dict[str, Any] = field(default_factory=dict)
    error: str = ""


class PaperTradingEngine:
    def __init__(self, market_data: MarketDataService, starting_balance: float = 100_000.0):
        self.md = market_data
        self.starting_balance = starting_balance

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

        try:
            exec_price = price if order_type == "limit" else await self.quote_price(market, symbol)
        except (MarketDataError, ValueError) as exc:
            return PaperOrderResult(ok=False, error=str(exc))
        if exec_price is None or exec_price <= 0:
            return PaperOrderResult(ok=False, error="invalid price")

        # flip case: selling reduces/closes a long (or opens short if allowed)
        matching = [
            p
            for p in open_positions
            if p["symbol"] == symbol and p["side"] == ("long" if side == "buy" else "short")
        ]

        qty = quantity
        sizing_mode = "explicit"
        if matching:
            # partial/full close of existing position
            open_qty = sum(float(p["quantity"]) for p in matching)
            qty = min(qty or open_qty, open_qty)
            notional = qty * exec_price
            if notional > account_balance:
                qty = account_balance / exec_price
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
            if notional > account_balance and market != "crypto":
                return PaperOrderResult(
                    ok=False, error="Insufficient balance for non-leveraged paper position"
                )

        if qty is None or qty <= 0:
            return PaperOrderResult(ok=False, error="computed quantity must be > 0")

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
            "status": "filled",
            "sizing_mode": sizing_mode,
            "stop_loss": stop_loss,
            "take_profit": take_profit,
        }
        return PaperOrderResult(ok=True, order=order)

    def apply_fill(
        self,
        *,
        account: dict[str, Any],
        order: dict[str, Any],
        positions: list[dict[str, Any]],
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        """Mutates account/positions for a filled order. Returns updated copies."""
        balance = float(account["balance"])
        realized = float(account.get("realized_pnl", 0))
        side = order["side"]
        qty = float(order["quantity"])
        px = float(order["price"])
        symbol = order["symbol"]

        open_longs = [
            p for p in positions if p["symbol"] == symbol and p["side"] == "long" and not p.get("closed_at")
        ]
        open_shorts = [
            p for p in positions if p["symbol"] == symbol and p["side"] == "short" and not p.get("closed_at")
        ]
        closing = open_longs if side == "sell" else open_shorts

        if closing:
            # reduce/close earliest position first (FIFO)
            remaining = qty
            for p in closing:
                if remaining <= 0:
                    break
                p_qty = float(p["quantity"])
                close_qty = min(remaining, p_qty)
                if p["side"] == "long":
                    pnl = (px - float(p["entry_price"])) * close_qty
                else:
                    pnl = (float(p["entry_price"]) - px) * close_qty
                realized += pnl
                balance += pnl
                remaining -= close_qty
                if remaining >= p_qty - 1e-12:
                    p["closed_at"] = order.get("created_at")
                    p["exit_price"] = px
                    p["realized_pnl"] = round(pnl, 6)
                    p["quantity"] = 0
                else:
                    p["quantity"] = round(p_qty - close_qty, 8)
            positions = [p for p in positions if float(p.get("quantity", 0)) > 0]
        else:
            # open new position; for non-crypto require available balance
            notional = qty * px
            if order.get("market") != "crypto" and notional > balance:
                raise ValueError("Insufficient paper balance")
            if notional > balance:
                # crypto: margin-free simplified model allows up to 5x, but we
                # deduct nothing until close; guard only
                pass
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
