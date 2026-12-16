import Link from "next/link";
import { LogoMark, Wordmark } from "@/components/Logo";

const FEATURES = [
  {
    n: "01",
    t: "Live market data",
    d: "Hyperliquid crypto streams 24/7 over REST + WebSocket, with NSE/BSE and Forex adapters behind freshness checks — signals are never generated from stale data.",
  },
  {
    n: "02",
    t: "Deterministic strategies",
    d: "31 strategies across price action, Smart Money Concepts, indicators and custom rules. Every signal ships with entry, stop, targets, R:R and the exact conditions checked.",
  },
  {
    n: "03",
    t: "Backtest & paper trade",
    d: "Cost-aware backtests with equity curves and per-trade stats, plus a virtual account that fills against real quotes — before you risk anything.",
  },
];

const STEPS = [
  { n: "1", t: "Pick your instrument", d: "Choose crypto, India or Forex from the live watchlist." },
  { n: "2", t: "Run the analysis", d: "The engine applies your strategy across timeframes and returns a verdict." },
  { n: "3", t: "Verify, then act", d: "Backtest the rule, paper trade it, and monitor it live." },
];

const STATS = [
  { v: "31", l: "strategies" },
  { v: "3", l: "markets" },
  { v: "24/7", l: "crypto data" },
  { v: "194", l: "engine tests" },
];

export default function Home() {
  return (
    <div className="relative flex min-h-full flex-col overflow-hidden">
      {/* decorative background */}
      <div className="pointer-events-none absolute inset-0" aria-hidden>
        <div
          className="absolute -top-40 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full opacity-60 blur-3xl animate-float-slow"
          style={{
            background:
              "radial-gradient(closest-side, rgba(212,175,55,0.16), rgba(212,175,55,0.04) 55%, transparent 75%)",
          }}
        />
        <div
          className="absolute inset-0 opacity-[0.35]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(35,35,38,0.55) 1px, transparent 1px), linear-gradient(90deg, rgba(35,35,38,0.55) 1px, transparent 1px)",
            backgroundSize: "56px 56px",
            maskImage:
              "radial-gradient(ellipse 75% 60% at 50% 30%, black 30%, transparent 100%)",
            WebkitMaskImage:
              "radial-gradient(ellipse 75% 60% at 50% 30%, black 30%, transparent 100%)",
          }}
        />
      </div>

      <header className="relative z-10 flex items-center justify-between border-b border-border/80 px-6 py-4 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <LogoMark className="h-8 w-8" />
          <div className="flex flex-col">
            <Wordmark />
            <span className="text-[9px] font-medium uppercase tracking-[0.18em] text-gold/70">
              Trading Intelligence
            </span>
          </div>
        </div>
        <nav className="flex items-center gap-3 text-sm">
          <span className="hidden items-center gap-1.5 text-[11px] text-muted sm:flex">
            <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-bull" />
            markets live
          </span>
          <Link
            href="/dashboard"
            className="rounded px-3 py-2 text-muted transition-colors hover:text-text"
          >
            Sign in
          </Link>
          <Link
            href="/dashboard"
            className="rounded bg-gold px-4 py-2 font-medium text-black transition-all hover:bg-[#e6c04a] hover:shadow-[0_0_24px_rgba(212,175,55,0.35)]"
          >
            Get started
          </Link>
        </nav>
      </header>

      <main className="relative z-10 flex flex-1 flex-col items-center px-6 py-16 text-center md:py-24">
        {/* hero */}
        <p className="mb-5 flex animate-fade-up items-center gap-2 rounded-full border border-gold/30 bg-gold/5 px-4 py-1.5 text-[11px] uppercase tracking-[0.28em] text-gold">
          <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-gold" />
          Multi-market · Crypto · India · Forex
        </p>
        <h1 className="max-w-3xl animate-fade-up delay-1 text-4xl font-semibold leading-[1.08] tracking-tight md:text-6xl">
          Evidence-based trading signals from{" "}
          <span className="text-shimmer">real market data</span>
        </h1>
        <p className="mt-6 max-w-2xl animate-fade-up delay-2 text-base leading-relaxed text-muted md:text-lg">
          QUONTRA monitors live markets, applies your selected strategy with a
          deterministic analysis engine, and returns BUY / SELL / HOLD / NO
          TRADE with entry, stop loss, targets and reasoning — plus backtesting
          and paper trading.
        </p>
        <div className="mt-9 flex animate-fade-up delay-3 flex-wrap items-center justify-center gap-3">
          <Link
            href="/dashboard"
            className="rounded bg-gold px-7 py-3 font-medium text-black transition-all hover:bg-[#e6c04a] hover:shadow-[0_0_32px_rgba(212,175,55,0.4)]"
          >
            Create free account
          </Link>
          <Link
            href="/dashboard"
            className="rounded border border-border px-7 py-3 text-text transition-all hover:border-gold/60 hover:text-gold"
          >
            Sign in
          </Link>
        </div>

        {/* stats strip */}
        <div className="mt-14 grid animate-fade-up delay-4 w-full max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
          {STATS.map((s) => (
            <div
              key={s.l}
              className="rounded-lg border border-border bg-panel/70 px-3 py-4 backdrop-blur transition-all hover:-translate-y-0.5 hover:border-gold/40"
            >
              <div className="text-2xl font-semibold text-gold">{s.v}</div>
              <div className="mt-1 text-[11px] uppercase tracking-wider text-muted">
                {s.l}
              </div>
            </div>
          ))}
        </div>

        {/* features */}
        <div className="mt-20 grid w-full max-w-5xl grid-cols-1 gap-4 text-left md:grid-cols-3">
          {FEATURES.map((f, i) => (
            <div
              key={f.t}
              className={`group rounded-xl border border-border bg-panel p-6 transition-all hover:-translate-y-1 hover:border-gold/40 hover:shadow-[0_12px_40px_-16px_rgba(212,175,55,0.25)] animate-fade-up delay-${i + 2}`}
            >
              <div className="font-mono text-xs tracking-widest text-gold/70 transition-colors group-hover:text-gold">
                {f.n}
              </div>
              <h3 className="mt-3 text-sm font-medium text-text">{f.t}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{f.d}</p>
            </div>
          ))}
        </div>

        {/* how it works */}
        <div className="mt-20 w-full max-w-5xl animate-fade-up delay-5">
          <p className="text-xs uppercase tracking-[0.3em] text-gold">How it works</p>
          <div className="mt-6 grid grid-cols-1 gap-4 text-left md:grid-cols-3">
            {STEPS.map((s) => (
              <div
                key={s.n}
                className="flex items-start gap-4 rounded-xl border border-border bg-panel/60 p-5"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gold/50 text-sm font-semibold text-gold">
                  {s.n}
                </span>
                <div>
                  <h4 className="text-sm font-medium text-text">{s.t}</h4>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted">{s.d}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* final CTA */}
        <div className="mt-20 w-full max-w-3xl animate-fade-up delay-5 rounded-2xl border border-gold/25 bg-gradient-to-b from-gold/[0.07] to-transparent px-8 py-10">
          <h2 className="text-2xl font-semibold tracking-tight">
            Analyze the market before it analyzes you.
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm text-muted">
            Free paper-trading workspace, real quotes, no credit card. Apply any
            of the 31 built-in strategies in minutes.
          </p>
          <Link
            href="/dashboard"
            className="mt-6 inline-block rounded bg-gold px-8 py-3 font-medium text-black transition-all hover:bg-[#e6c04a] hover:shadow-[0_0_32px_rgba(212,175,55,0.4)]"
          >
            Get started free
          </Link>
        </div>
      </main>

      <footer className="relative z-10 border-t border-border/80 px-6 py-6">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-3 text-[11px] text-muted sm:flex-row">
          <div className="flex flex-col items-center gap-1 sm:items-start">
            <span className="text-gold">QUONTRA</span>
            <span>Built by HAPPY KIRTANIA · India, West Bengal</span>
          </div>
          <span className="text-center">
            Market data via Hyperliquid · Signals are informational, not
            financial advice.
          </span>
          <div className="flex gap-4">
            <Link href="/about" className="transition-colors hover:text-text">
              About
            </Link>
            <Link href="/contact" className="transition-colors hover:text-text">
              Contact
            </Link>
            <Link href="/privacy" className="transition-colors hover:text-text">
              Privacy
            </Link>
            <Link href="/terms" className="transition-colors hover:text-text">
              Terms
            </Link>
            <a
              href="mailto:happykirtania@gmail.com"
              className="transition-colors hover:text-text"
            >
              Feedback
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
