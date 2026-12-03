"""Sweep: run every registered strategy against live BTC 1h data."""

import asyncio
import time

from quontra_api.engine import AnalysisEngine
from quontra_api.marketdata import MarketDataService
from quontra_api.strategies import list_strategies


async def main() -> None:
    md = MarketDataService()
    eng = AnalysisEngine(md)
    ok = fail = 0
    with_reason = 0
    t0 = time.time()
    for s in list_strategies():
        t = time.time()
        key = s["key"]
        try:
            r = await eng.analyze("crypto", "BTC", key, "1h")
            sig = r.signal
            why = bool(sig.get("explanation"))
            with_reason += int(why)
            print(
                f"OK   {key:14} {sig['direction']:9} "
                f"conf={sig.get('confidence', 0):3} why={why} {time.time() - t:.1f}s"
            )
            ok += 1
        except Exception as e:  # noqa: BLE001
            print(f"FAIL {key:14} {type(e).__name__}: {e}")
            fail += 1
    print(f"--- ok={ok} fail={fail} with_reason={with_reason} total={time.time() - t0:.0f}s")
    await md.close()


if __name__ == "__main__":
    asyncio.run(main())
