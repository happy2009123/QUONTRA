import type { Metadata } from "next";
import Link from "next/link";
import { LogoMark, Wordmark } from "@/components/Logo";

export const metadata: Metadata = {
  title: "About",
  description:
    "QUONTRA is a multi-market trading intelligence terminal built around a deterministic strategy engine, cost-aware backtesting and realistic paper trading. Founded by Happy Kirtania, India, West Bengal.",
};

const PILLARS = [
  {
    t: "Deterministic engine first",
    d: "Every signal is produced by fixed rules over real candles with entry, stop, targets, R:R and the exact conditions checked. AI may explain a verified signal; it never invents one.",
  },
  {
    t: "Evidence over vibes",
    d: "Cost-aware backtests with no look-ahead, portfolio aggregation and risk metrics (Sharpe, Sortino, Calmar, CAGR, exposure) so a strategy has to prove itself before it gets trusted.",
  },
  {
    t: "Practice before risk",
    d: "A paper account that fills against real quotes with commission, slippage, margin, resting limit orders and automatic TP/SL — the closest thing to trading without losing money to learn.",
  },
  {
    t: "Multi-market by design",
    d: "Crypto 24/7, Indian equities and indices, forex and global indices in one terminal, with freshness checks so stale data never produces a signal.",
  },
];

export default function AboutPage() {
  return (
    <div className="min-h-full">
      <header className="flex items-center justify-between border-b border-border/80 px-6 py-4">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark className="h-8 w-8" />
          <Wordmark />
        </Link>
        <nav className="flex items-center gap-4 text-xs text-muted">
          <Link href="/contact" className="transition-colors hover:text-text">
            Contact
          </Link>
          <Link href="/privacy" className="transition-colors hover:text-text">
            Privacy
          </Link>
          <Link href="/terms" className="transition-colors hover:text-text">
            Terms
          </Link>
          <Link href="/" className="transition-colors hover:text-text">
            Home
          </Link>
        </nav>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-12">
        <p className="text-xs uppercase tracking-[0.3em] text-gold">About</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-text">
          Evidence-based trading intelligence
        </h1>
        <p className="mt-5 text-sm leading-relaxed text-muted">
          QUONTRA is a multi-market trading terminal: live data across crypto, Indian
          equities, forex and indices; 31 deterministic strategies; cost-aware backtesting;
          paper trading with real fills; and price alerts that re-arm with a cooldown. The
          guiding principle is simple: a signal must be verifiable, and any AI on top of it
          may only explain what the engine already proved.
        </p>

        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          {PILLARS.map((p) => (
            <div key={p.t} className="rounded-xl border border-border bg-panel p-5">
              <h2 className="text-sm font-medium text-gold">{p.t}</h2>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">{p.d}</p>
            </div>
          ))}
        </div>

        <div className="mt-12 rounded-2xl border border-gold/25 bg-gradient-to-b from-gold/[0.07] to-transparent px-6 py-8">
          <p className="text-xs uppercase tracking-[0.3em] text-gold">Founder</p>
          <h2 className="mt-2 text-xl font-semibold text-text">HAPPY KIRTANIA</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            QUONTRA is built by Happy Kirtania, a young developer from India, West Bengal,
            studying in Kendriya Vidyalaya Ranaghat. It is an independent project with one
            goal: give individual traders the same depth of analysis a professional desk
            gets.
          </p>
          <p className="mt-3 text-[13px] text-muted">
            Questions or feedback:{" "}
            <a
              href="mailto:happykirtania@gmail.com"
              className="text-gold underline-offset-2 hover:underline"
            >
              happykirtania@gmail.com
            </a>
          </p>
        </div>

        <p className="mt-8 text-[11px] leading-relaxed text-muted">
          QUONTRA is informational and educational software. Nothing on this site is
          financial advice. Trading involves substantial risk of loss.
        </p>
      </main>

      <footer className="border-t border-border/80 px-6 py-6 text-center text-[11px] text-muted">
        © 2026 QUONTRA · Built by HAPPY KIRTANIA (India, West Bengal) ·{" "}
        <Link href="/contact" className="hover:text-text">
          Contact
        </Link>{" "}
        ·{" "}
        <Link href="/privacy" className="hover:text-text">
          Privacy
        </Link>{" "}
        ·{" "}
        <Link href="/terms" className="hover:text-text">
          Terms
        </Link>
      </footer>
    </div>
  );
}
