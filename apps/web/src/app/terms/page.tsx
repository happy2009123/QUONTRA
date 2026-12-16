import type { Metadata } from "next";
import Link from "next/link";
import { LogoMark, Wordmark } from "@/components/Logo";

export const metadata: Metadata = {
  title: "Terms of Service · QUONTRA",
  description:
    "The terms that govern use of QUONTRA: informational analysis only, no financial advice, risk disclosure, acceptable use, data providers, and liability.",
};

const UPDATED = "December 16, 2026";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold uppercase tracking-[0.18em] text-gold">{title}</h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed text-muted">{children}</div>
    </section>
  );
}

export default function TermsPage() {
  return (
    <div className="min-h-full">
      <header className="flex items-center justify-between border-b border-border/80 px-6 py-4">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark className="h-8 w-8" />
          <Wordmark />
        </Link>
        <nav className="flex items-center gap-4 text-xs text-muted">
          <Link href="/privacy" className="transition-colors hover:text-text">
            Privacy
          </Link>
          <Link href="/" className="transition-colors hover:text-text">
            Home
          </Link>
        </nav>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-12">
        <p className="text-xs uppercase tracking-[0.3em] text-gold">Legal</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-text">Terms of Service</h1>
        <p className="mt-2 text-xs text-muted">Last updated: {UPDATED}</p>

        <p className="mt-6 text-sm leading-relaxed text-muted">
          These terms govern your use of QUONTRA, operated by Happy Kirtania (India, West
          Bengal). By using the product you agree to them. Questions:{" "}
          <a href="mailto:happykirtania@gmail.com" className="text-gold underline-offset-2 hover:underline">
            happykirtania@gmail.com
          </a>
          .
        </p>

        <Section title="What QUONTRA is">
          <p>
            QUONTRA is an informational trading-analysis workspace: it computes signals,
            runs historical backtests, and simulates paper trades. It does not execute real
            orders, hold funds, or connect to a broker for live trading.
          </p>
        </Section>

        <Section title="Not financial advice">
          <p>
            Nothing in QUONTRA is financial, investment, legal or tax advice, and nothing is
            a recommendation to buy or sell any instrument. Signals, scores, backtests and AI
            explanations are informational and educational only. You are solely responsible
            for your decisions.
          </p>
        </Section>

        <Section title="Risk disclosure">
          <p>
            Trading involves substantial risk of loss. Past performance, backtests and paper
            results do not guarantee future outcomes. A deterministic strategy can be wrong;
            markets are noisy. Only risk what you can afford to lose.
          </p>
        </Section>

        <Section title="Acceptable use">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>Do not abuse, overload or attempt to circumvent rate limits or security controls.</li>
            <li>Do not use the service for unlawful purposes or to infringe others&apos; rights.</li>
            <li>Keep your credentials secure; you are responsible for activity under your account.</li>
          </ul>
        </Section>

        <Section title="Market data">
          <p>
            Quotes and candles come from third-party providers (for example Hyperliquid and
            Yahoo Finance). Data may be delayed, incomplete or unavailable; we validate and
            flag staleness where possible but do not warrant its accuracy.
          </p>
        </Section>

        <Section title="Paper trading">
          <p>
            Paper trading is simulated. Fills are modeled against real quotes with assumed
            costs, but they are not real executions and no money is at stake or transferred.
          </p>
        </Section>

        <Section title="Intellectual property">
          <p>
            The QUONTRA product, name and design are owned by Happy Kirtania. Content you
            create (watchlists, strategies, notes) remains yours; we store it only to provide
            the service.
          </p>
        </Section>

        <Section title="Disclaimers and liability">
          <p>
            The service is provided &quot;as is&quot; without warranties of any kind,
            express or implied, including fitness for a particular purpose or
            uninterrupted availability. To the maximum extent permitted by law, we are not
            liable for indirect, incidental or consequential damages, or for trading
            losses, arising from your use of the service.
          </p>
        </Section>

        <Section title="Changes and termination">
          <p>
            We may change the product or these terms over time (the date above reflects the
            latest version) and may suspend accounts that violate them. Continued use after
            a change means acceptance.
          </p>
        </Section>

        <Section title="Governing law">
          <p>
            These terms are governed by the laws of India, with jurisdiction in West Bengal,
            without prejudice to mandatory consumer protections where you live.
          </p>
        </Section>

        <Section title="Contact">
          <p>
            Happy Kirtania · QUONTRA · India, West Bengal ·{" "}
            <a href="mailto:happykirtania@gmail.com" className="text-gold underline-offset-2 hover:underline">
              happykirtania@gmail.com
            </a>
          </p>
        </Section>
      </main>

      <footer className="border-t border-border/80 px-6 py-6 text-center text-[11px] text-muted">
        © 2026 QUONTRA · Built by HAPPY KIRTANIA (India, West Bengal) ·{" "}
        <Link href="/privacy" className="hover:text-text">
          Privacy
        </Link>{" "}
        ·{" "}
        <a href="mailto:happykirtania@gmail.com" className="hover:text-text">
          Feedback
        </a>
      </footer>
    </div>
  );
}
