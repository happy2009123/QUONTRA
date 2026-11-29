import Link from "next/link";

export default function Home() {
  return (
    <div className="flex min-h-full flex-col">
      <header className="flex items-center justify-between border-b border-border px-6 py-4">
        <div className="flex items-center gap-2">
          <span className="text-xl font-semibold tracking-tight text-gold">QUONTRA</span>
          <span className="rounded border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-widest text-muted">
            Trading Intelligence
          </span>
        </div>
        <nav className="flex items-center gap-3 text-sm">
          <Link
            href="/login"
            className="rounded px-3 py-2 text-muted transition-colors hover:text-text"
          >
            Sign in
          </Link>
          <Link
            href="/register"
            className="rounded bg-gold px-4 py-2 font-medium text-black transition-opacity hover:opacity-90"
          >
            Get started
          </Link>
        </nav>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
        <p className="mb-4 text-xs uppercase tracking-[0.3em] text-gold">
          Multi-market · Crypto · India · Forex
        </p>
        <h1 className="max-w-3xl text-4xl font-semibold leading-tight tracking-tight md:text-5xl">
          Evidence-based trading signals from{" "}
          <span className="text-gold">real market data</span>
        </h1>
        <p className="mt-5 max-w-2xl text-muted">
          QUONTRA monitors live markets, applies your selected strategy with a deterministic
          analysis engine, and returns BUY / SELL / HOLD / NO TRADE with entry, stop loss,
          targets and reasoning — plus backtesting and paper trading.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/register"
            className="rounded bg-gold px-6 py-3 font-medium text-black transition-opacity hover:opacity-90"
          >
            Create account
          </Link>
          <Link
            href="/login"
            className="rounded border border-border px-6 py-3 text-text transition-colors hover:border-gold/50"
          >
            Sign in
          </Link>
        </div>

        <div className="mt-16 grid w-full max-w-4xl grid-cols-1 gap-4 text-left sm:grid-cols-3">
          {[
            {
              t: "Live market data",
              d: "Hyperliquid crypto (REST + WebSocket), NSE/BSE and Forex adapters with freshness checks.",
            },
            {
              t: "Deterministic strategies",
              d: "40+ strategies across price action, SMC, indicators and custom rules — each with its own logic.",
            },
            {
              t: "Backtest & paper trade",
              d: "Cost-aware backtests with equity curves, and a virtual account against real prices.",
            },
          ].map((f) => (
            <div key={f.t} className="rounded-lg border border-border bg-panel p-5">
              <h3 className="text-sm font-medium text-gold">{f.t}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{f.d}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
