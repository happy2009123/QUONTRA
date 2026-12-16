"""Specialised cooperating agents.

Each agent consumes the shared context, appends structured messages, and may
request additional analysis (the orchestrator bounds how many extra rounds a
request can cause). Agents obtain every number through the ToolBox; none of
them invents data.
"""

from __future__ import annotations

from typing import Any

from .llm import reason_json
from .schema import AgentMessage, Decision, Evidence, Hypothesis
from .tools import ToolBox


def _fmt(v: float | None, digits: int = 2) -> str:
    return "n/a" if v is None else f"{v:.{digits}f}"


class MarketIntelligenceAgent:
    name = "market-intelligence"

    async def run(self, ctx: dict[str, Any]) -> AgentMessage | None:
        snap: dict[str, Any] = ctx["snap"]
        available = [tf for tf, v in snap.items() if v.get("available")]
        evidence = []
        for tf in available:
            s = snap[tf]
            evidence.append(
                Evidence(
                    claim=(
                        f"{tf}: last {_fmt(s['last'])} · RSI {_fmt(s['rsi14'], 1)} · "
                        f"ATR% {_fmt(s['atr_pct'])} · EMA20 slope {_fmt(s['ema20_slope_pct'], 3)}%"
                    ),
                    source=f"candles.{tf}",
                    value={
                        "last": s["last"],
                        "rsi14": s["rsi14"],
                        "atr_pct": s["atr_pct"],
                        "ema20": s["ema20"],
                        "ema50": s["ema50"],
                        "as_of": s["as_of"],
                    },
                )
            )
        requested = None
        missing = [tf for tf in ("4h", "1D") if tf not in snap]
        if len(available) < 2 and missing:
            requested = missing[0]
        return AgentMessage(
            agent=self.name,
            role="observation",
            summary=(
                f"Regime on {ctx['timeframe']}: {ctx['regime']}. "
                f"{len(available)} timeframe(s) available: {', '.join(available) or 'none'}."
            ),
            evidence=evidence,
            requested=requested,
        )


class StrategyResearchAgent:
    name = "strategy-research"

    async def run(self, ctx: dict[str, Any]) -> AgentMessage | None:
        tools: ToolBox = ctx["tools"]
        candidates = tools.candidate_strategies(ctx["regime"], limit=2)
        results = []
        for key in candidates:
            results.append(
                await tools.backtest(key, ctx["market"], ctx["symbol"], ctx["timeframe"])
            )
        ctx["backtests"] = results
        ok = [r for r in results if "error" not in r]
        evidence = [
            Evidence(
                claim=(
                    f"{r['strategy']}: {r['trades']} trades · win {r['win_rate'] * 100:.1f}% · "
                    f"sharpe {_fmt(r['sharpe'])} · net {_fmt(r['net_pnl_pct'])}% · "
                    f"maxDD {_fmt(r['max_drawdown_pct'])}%"
                ),
                source=f"backtest.{r['strategy']}",
                value=r,
            )
            for r in ok
        ]
        for r in results:
            if "error" in r:
                evidence.append(
                    Evidence(
                        claim=f"{r['strategy']}: backtest unavailable ({r['error'][:120]})",
                        source=f"backtest.{r['strategy']}",
                        value=None,
                    )
                )
        best = max(ok, key=lambda r: (r["sharpe"], r["win_rate"]), default=None)
        ctx["best_backtest"] = best
        summary = (
            f"Tested {', '.join(candidates)} on {ctx['timeframe']}; "
            + (
                f"best edge: {best['strategy']} (sharpe {_fmt(best['sharpe'])}, win {best['win_rate'] * 100:.1f}%)."
                if best
                else "no candidate produced a usable backtest."
            )
        )
        return AgentMessage(self.name, "observation", summary, evidence)


class TechnicalAnalysisAgent:
    name = "technical-analysis"

    async def run(self, ctx: dict[str, Any]) -> AgentMessage | None:
        candles = ctx.get("candles") or []
        if len(candles) < 40:
            return AgentMessage(
                self.name, "request", "Not enough candles for structure analysis.", [], "4h"
            )
        levels = ToolBox.levels(candles)
        liq = ToolBox.liquidity(candles)
        ctx["levels"] = levels
        ctx["liquidity"] = liq
        price = candles[-1].close
        atr_v = ctx["snap"].get(ctx["timeframe"], {}).get("atr14") or price * 0.005

        sup = levels["support"][0]["price"] if levels["support"] else None
        res = levels["resistance"][0]["price"] if levels["resistance"] else None
        dist_sup = (price - sup) / price * 100 if sup else None
        dist_res = (res - price) / price * 100 if res else None

        regime = ctx["regime"].split(":")[0]
        side: str = "flat"
        rationale = ""
        if regime == "trend_up":
            side = "long"
            rationale = f"Uptrend regime with price {_fmt(dist_sup)}% above nearest support."
        elif regime == "trend_down":
            side = "short"
            rationale = f"Downtrend regime with price {_fmt(dist_res)}% below nearest resistance."
        elif sup is not None and dist_sup is not None and dist_sup <= atr_v / price * 100 * 0.6:
            side = "long"
            rationale = "Range regime; price is testing support."
        elif res is not None and dist_res is not None and dist_res <= atr_v / price * 100 * 0.6:
            side = "short"
            rationale = "Range regime; price is testing resistance."

        evidence = [
            Evidence(
                claim=(
                    f"Structure: {len(levels['support'])} support / {len(levels['resistance'])} "
                    f"resistance clusters · equal highs {liq['equal_highs'][-1:] or 'none'} · "
                    f"equal lows {liq['equal_lows'][-1:] or 'none'}"
                ),
                source="structure",
                value=levels,
            ),
            Evidence(
                claim=(
                    f"Liquidity: swept highs={liq['swept_highs']} · swept lows={liq['swept_lows']}"
                ),
                source="liquidity",
                value=liq,
            ),
        ]

        hyp: Hypothesis | None = None
        if side == "long":
            stop_ref = (sup - atr_v * 0.25) if sup is not None else price - atr_v * 1.5
            entry = price
            stop = min(stop_ref, entry - atr_v * 0.6)
            targets = [r["price"] for r in levels["resistance"]] or [entry + (entry - stop) * 2, entry + (entry - stop) * 3]
            hyp = Hypothesis("long", entry, stop, targets[:2], rationale)
        elif side == "short":
            stop_ref = (res + atr_v * 0.25) if res is not None else price + atr_v * 1.5
            entry = price
            stop = max(stop_ref, entry + atr_v * 0.6)
            targets = [s["price"] for s in levels["support"]] or [entry - (stop - entry) * 2, entry - (stop - entry) * 3]
            hyp = Hypothesis("short", entry, stop, targets[:2], rationale)
        else:
            hyp = Hypothesis("flat", price, price, [], "No side has an edge from structure alone.")
            rationale = "Price is mid-range with no directional structure edge."

        ctx["hypothesis"] = hyp
        return AgentMessage(
            self.name,
            "hypothesis",
            f"Working hypothesis: {side.upper()} @ {_fmt(price)}. {rationale}",
            evidence,
        )


class RiskAnalysisAgent:
    name = "risk-analysis"

    async def run(self, ctx: dict[str, Any]) -> AgentMessage | None:
        hyp: Hypothesis | None = ctx.get("hypothesis")
        if hyp is None or hyp.side == "flat":
            ctx["risk"] = None
            return AgentMessage(self.name, "observation", "No directional hypothesis to size.")
        risk = ToolBox.risk(hyp.entry, hyp.stop, hyp.targets)
        ctx["risk"] = risk
        if not risk.get("valid", False):
            reason = risk.get("reason") or "first target below 1R"
            return AgentMessage(
                self.name,
                "challenge",
                f"Risk check failed: {reason}. Position is unsizable as proposed.",
                [Evidence("risk rejected", "risk", risk)],
            )
        evidence = [
            Evidence(
                claim=(
                    f"R:R {risk['best_rr']} · size {risk['position_size']} units · "
                    f"risk ₹{risk['risk_amount']} of ₹10,000 · notional ₹{risk['notional']}"
                ),
                source="risk",
                value=risk,
            )
        ]
        if risk["notional"] > 10_000 * 5:
            evidence.append(
                Evidence(
                    "Notional exceeds the 5x leverage guard.",
                    "risk",
                    risk["notional"],
                )
            )
        return AgentMessage(self.name, "observation", f"Risk assessed: best R:R {risk['best_rr']}.", evidence)


class DecisionCriticAgent:
    name = "decision-critic"

    async def run(self, ctx: dict[str, Any]) -> AgentMessage | None:
        snap = ctx["snap"]
        hyp: Hypothesis = ctx.get("hypothesis") or Hypothesis("flat", 0, 0, [], "")
        risk = ctx.get("risk") or {}
        best = ctx.get("best_backtest")
        conflicts: list[Evidence] = []
        supports: list[Evidence] = []

        side_dir = 1 if hyp.side == "long" else (-1 if hyp.side == "short" else 0)

        agreement = 0
        for tf, s in snap.items():
            if not s.get("available") or side_dir == 0:
                continue
            price, e20, e50 = s.get("last"), s.get("ema20"), s.get("ema50")
            if not (price and e20 and e50):
                continue
            tf_dir = 1 if price > e50 else -1
            if tf_dir == side_dir:
                agreement += 1
                supports.append(
                    Evidence(f"{tf} trend agrees with {hyp.side}", f"candles.{tf}")
                )
            else:
                agreement -= 1
                conflicts.append(
                    Evidence(f"{tf} trend opposes {hyp.side}", f"candles.{tf}")
                )

        if best:
            if best["sharpe"] >= 0.5 and best["win_rate"] >= 0.45:
                supports.append(
                    Evidence(
                        f"Historical edge: {best['strategy']} sharpe {best['sharpe']} win {best['win_rate'] * 100:.0f}%",
                        f"backtest.{best['strategy']}",
                    )
                )
            else:
                conflicts.append(
                    Evidence(
                        f"Weak historical edge: {best['strategy']} sharpe {best['sharpe']} win {best['win_rate'] * 100:.0f}%",
                        f"backtest.{best['strategy']}",
                    )
                )
        else:
            conflicts.append(Evidence("No usable backtest evidence", "backtest"))

        if risk and risk.get("valid"):
            if risk["best_rr"] >= 2:
                supports.append(Evidence(f"Reward:risk {risk['best_rr']} ≥ 2", "risk"))
            elif risk["best_rr"] < 1.5:
                conflicts.append(Evidence(f"Thin reward:risk {risk['best_rr']} < 1.5", "risk"))
        elif hyp.side != "flat":
            conflicts.append(Evidence("Risk sizing rejected the setup", "risk"))

        liq = ctx.get("liquidity") or {}
        if hyp.side == "long" and liq.get("swept_highs"):
            conflicts.append(Evidence("Recent liquidity sweep above (bull trap risk)", "liquidity"))
        if hyp.side == "short" and liq.get("swept_lows"):
            conflicts.append(Evidence("Recent liquidity sweep below (bear trap risk)", "liquidity"))

        llm_note = await reason_json(
            {
                "goal": ctx.get("goal", ""),
                "regime": ctx["regime"],
                "hypothesis": hyp.to_dict(),
                "risk": risk,
                "best_backtest": best,
                "timeframes": {
                    tf: {k: s.get(k) for k in ("available", "last", "rsi14", "atr_pct", "ema20_slope_pct")}
                    for tf, s in snap.items()
                },
                "conflicts": [c.claim for c in conflicts],
                "supports": [s.claim for s in supports],
            }
        )
        adj = 0
        alternatives: list[str] = []
        if llm_note:
            ctx["source"] = "llm-assisted"
            adj = int(llm_note.get("confidence_adjustment") or 0)
            if llm_note.get("challenge"):
                conflicts.append(Evidence(str(llm_note["challenge"])[:280], "llm-review"))
            if llm_note.get("alternative"):
                alternatives.append(str(llm_note["alternative"])[:280])

        if ctx["regime"].split(":")[0] == "range":
            alternatives.append("Range continuation: fade the range edge instead of chasing a trend.")

        severe = len([c for c in conflicts if c.source != "candles"]) + max(0, -agreement)
        confidence = 50 + agreement * 6
        if best:
            confidence += max(-15, min(20, int(best["sharpe"] * 10)))
        if risk and risk.get("valid") and risk["best_rr"] >= 2:
            confidence += 5
        confidence -= 8 * len([c for c in conflicts if c.source in ("risk", "liquidity", "backtest")])
        confidence += adj
        confidence = max(5, min(95, confidence))

        blocked = (
            hyp.side == "flat"
            or severe >= 3
            or (risk is not None and not risk.get("valid", False))
            or best is None
        )
        action = "HOLD"
        if not blocked:
            action = "BUY" if hyp.side == "long" else "SELL"

        entry_zone = None
        if hyp.side != "flat" and not blocked:
            pad = abs(hyp.entry - hyp.stop) * 0.1
            entry_zone = [round(hyp.entry - pad, 6), round(hyp.entry + pad, 6)]

        invalidation = []
        if hyp.side != "flat":
            invalidation.append(f"Price closes beyond stop {hyp.stop:.4f} on {ctx['timeframe']}")
            invalidation.append("Regime flips against the position on the higher timeframe")
        invalidation.append("Market data becomes stale or unavailable")

        rationale = (
            f"{'Blocked → HOLD' if blocked else action + ' ' + hyp.side}. "
            f"Regime {ctx['regime']}; {len(supports)} supporting vs {len(conflicts)} contradicting evidence; "
            + (f"best backtest {best['strategy']} sharpe {best['sharpe']}." if best else "no backtest evidence.")
        )
        if blocked:
            reasons = []
            if hyp.side == "flat":
                reasons.append("no directional structure edge")
            if severe >= 3:
                reasons.append(f"{severe} severe conflicts")
            if risk is not None and not risk.get("valid", False):
                reasons.append("risk sizing rejected the setup")
            if best is None:
                reasons.append("no usable backtest")
            rationale += " Reasons: " + "; ".join(reasons) + "."

        decision = Decision(
            action=action,
            market=ctx["market"],
            instrument=ctx["symbol"],
            timeframe=ctx["timeframe"],
            regime=ctx["regime"],
            entry_zone=entry_zone,
            stop_loss=None if blocked else hyp.stop,
            targets=[] if blocked else hyp.targets,
            risk_reward=(risk.get("best_rr") if not blocked and risk else None),
            confidence=confidence,
            confidence_method=(
                "calibrated: base 50 + 6×(TF agreement) + backtest-sharpe term (-15..+20) "
                "+ 5 if R:R≥2 − 8×(risk/liquidity/backtest conflicts) + bounded LLM adjustment (±15); clamped 5-95"
            ),
            evidence_for=[s.to_dict() for s in supports],
            evidence_against=[c.to_dict() for c in conflicts],
            rationale=rationale,
            invalidation=invalidation,
            alternatives=alternatives,
            source=ctx.get("source", "deterministic"),
            goal=ctx.get("goal", ""),
        )
        ctx["decision"] = decision
        return AgentMessage(
            self.name,
            "decision",
            f"Final call: {action} at confidence {confidence}.",
            [Evidence(rationale, "decision", decision.to_dict())],
        )


class ContinuousMonitoringAgent:
    name = "continuous-monitoring"

    async def run(self, ctx: dict[str, Any]) -> AgentMessage | None:
        decision: Decision | None = ctx.get("decision")
        if decision is None:
            return None
        if decision.action != "HOLD":
            decision.monitor = {
                "market": ctx["market"],
                "symbol": ctx["symbol"],
                "timeframe": ctx["timeframe"],
                "side": "long" if decision.action == "BUY" else "short",
                "entry_zone": decision.entry_zone,
                "stop": decision.stop_loss,
                "targets": decision.targets,
                "regime": decision.regime,
                "status": "active",
                "created_at": decision.generated_at,
            }
        return AgentMessage(
            self.name,
            "observation",
            (
                "Thesis registered for continuous reassessment (invalidation and targets monitored)."
                if decision.monitor
                else "HOLD has no thesis to monitor; watchlist entry only."
            ),
        )
