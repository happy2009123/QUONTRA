import type { Metadata } from "next";
import Link from "next/link";
import { LogoMark, Wordmark } from "@/components/Logo";

export const metadata: Metadata = {
  title: "Privacy Policy · QUONTRA",
  description:
    "How QUONTRA collects, uses and protects your data: account details, workspace preferences, cookies and local storage, third-party processors, and your rights.",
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

export default function PrivacyPage() {
  return (
    <div className="min-h-full">
      <header className="flex items-center justify-between border-b border-border/80 px-6 py-4">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark className="h-8 w-8" />
          <Wordmark />
        </Link>
        <nav className="flex items-center gap-4 text-xs text-muted">
          <Link href="/terms" className="transition-colors hover:text-text">
            Terms
          </Link>
          <Link href="/" className="transition-colors hover:text-text">
            Home
          </Link>
        </nav>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-12">
        <p className="text-xs uppercase tracking-[0.3em] text-gold">Legal</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-text">Privacy Policy</h1>
        <p className="mt-2 text-xs text-muted">Last updated: {UPDATED}</p>

        <p className="mt-6 text-sm leading-relaxed text-muted">
          QUONTRA is a trading-analysis workspace operated by Happy Kirtania (India, West
          Bengal). This policy explains what we collect, why, and the choices you have. For
          anything here, write to{" "}
          <a href="mailto:happykirtania@gmail.com" className="text-gold underline-offset-2 hover:underline">
            happykirtania@gmail.com
          </a>
          .
        </p>

        <Section title="What we collect">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <span className="text-text">Account information</span> — email address and
              display name when you create an account (authentication is handled by our
              processor, Supabase).
            </li>
            <li>
              <span className="text-text">Workspace data</span> — watchlists, saved
              strategies, price alerts, paper-trading positions and orders, backtest runs,
              and notification preferences you create inside the product.
            </li>
            <li>
              <span className="text-text">Technical data</span> — minimal request logs
              (route, status, timing) used for reliability and rate limiting. We do not run
              advertising trackers or fingerprinting.
            </li>
          </ul>
        </Section>

        <Section title="Cookies and local storage">
          <p>
            We use strictly necessary cookies for sign-in sessions and local storage for
            workspace preferences and your cookie-consent choice. No advertising or
            cross-site tracking cookies are used. You can clear them from your browser at any
            time; the consent banner will then ask again.
          </p>
        </Section>

        <Section title="How we use it">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>Provide the service: analysis, signals, backtesting and paper trading.</li>
            <li>Deliver the alerts and notifications you configure.</li>
            <li>Keep the product secure: rate limiting, abuse prevention, error diagnosis.</li>
            <li>Improve the product with aggregated, non-identifying usage signals.</li>
          </ul>
          <p>We do not sell personal data, and we do not use yours for advertising.</p>
        </Section>

        <Section title="Service providers">
          <p>
            We share data only with processors that help run the service, under their own
            security commitments: Supabase (authentication and database), Railway (API
            hosting), Vercel (web hosting), and market-data providers such as Hyperliquid and
            Yahoo Finance (public market data only). If you enable Telegram or webhook
            notifications, the content you choose to send goes to those channels.
          </p>
        </Section>

        <Section title="Retention and deletion">
          <p>
            Workspace data is kept while your account is active. You can delete individual
            items in the product, and you may request full account deletion by emailing us —
            we remove your account and associated workspace data within 30 days, except
            where records must be kept for security or legal reasons.
          </p>
        </Section>

        <Section title="Your choices and rights">
          <p>
            You can access, correct, export or delete your data, and object to processing,
            by contacting us. Depending on where you live (for example under GDPR or Indian
            law), you may have additional statutory rights; we honor them on request. You may
            also lodge a complaint with your local data-protection authority.
          </p>
        </Section>

        <Section title="Children">
          <p>
            QUONTRA is for adults. It is not directed to anyone under 18, and we do not
            knowingly collect data from children.
          </p>
        </Section>

        <Section title="Security and changes">
          <p>
            Data is encrypted in transit (HTTPS) and stored with row-level access controls.
            No system is perfectly secure, so use a strong, unique password. We may update
            this policy as the product evolves; material changes will be reflected by the
            date above.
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
        <Link href="/terms" className="hover:text-text">
          Terms
        </Link>{" "}
        ·{" "}
        <a href="mailto:happykirtania@gmail.com" className="hover:text-text">
          Feedback
        </a>
      </footer>
    </div>
  );
}
