import type { Metadata } from "next";
import Link from "next/link";
import { LogoMark, Wordmark } from "@/components/Logo";

export const metadata: Metadata = {
  title: "Contact",
  description:
    "Contact QUONTRA for support, feedback, data issues or privacy requests: happykirtania@gmail.com. Founded by Happy Kirtania, India, West Bengal.",
};

const TOPICS = [
  { t: "Bug reports", d: "What you did, what you expected, what happened. A screenshot or the symbol/timeframe helps a lot." },
  { t: "Data issues", d: "Wrong or stale prices, missing instruments, a timeframe that fails. Tell us the market and symbol." },
  { t: "Feature requests", d: "What would make the terminal more useful for how you actually trade." },
  { t: "Privacy requests", d: "Access, correction or deletion of your data — see the Privacy Policy for scope." },
];

export default function ContactPage() {
  return (
    <div className="min-h-full">
      <header className="flex items-center justify-between border-b border-border/80 px-6 py-4">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark className="h-8 w-8" />
          <Wordmark />
        </Link>
        <nav className="flex items-center gap-4 text-xs text-muted">
          <Link href="/about" className="transition-colors hover:text-text">
            About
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
        <p className="text-xs uppercase tracking-[0.3em] text-gold">Contact</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-text">
          Talk to the person who built it
        </h1>
        <p className="mt-5 text-sm leading-relaxed text-muted">
          QUONTRA is an independent project, so support goes straight to the founder. Write
          to{" "}
          <a
            href="mailto:happykirtania@gmail.com"
            className="text-gold underline-offset-2 hover:underline"
          >
            happykirtania@gmail.com
          </a>{" "}
          and you&apos;ll hear back, usually within a couple of days.
        </p>

        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          {TOPICS.map((t) => (
            <div key={t.t} className="rounded-xl border border-border bg-panel p-5">
              <h2 className="text-sm font-medium text-gold">{t.t}</h2>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">{t.d}</p>
            </div>
          ))}
        </div>

        <div className="mt-10 rounded-2xl border border-gold/25 bg-gradient-to-b from-gold/[0.07] to-transparent px-6 py-8 text-center">
          <p className="text-sm text-muted">Email</p>
          <a
            href="mailto:happykirtania@gmail.com"
            className="mt-2 inline-block text-lg font-medium text-gold underline-offset-4 hover:underline"
          >
            happykirtania@gmail.com
          </a>
          <p className="mt-3 text-[11px] text-muted">
            No contact form on purpose: email is the whole inbox, and there is no form
            endpoint for spammers to abuse.
          </p>
        </div>

        <p className="mt-8 text-[11px] leading-relaxed text-muted">
          QUONTRA · Happy Kirtania · India, West Bengal. For legal details see{" "}
          <Link href="/privacy" className="text-gold hover:underline">
            Privacy Policy
          </Link>{" "}
          and{" "}
          <Link href="/terms" className="text-gold hover:underline">
            Terms of Service
          </Link>
          .
        </p>
      </main>

      <footer className="border-t border-border/80 px-6 py-6 text-center text-[11px] text-muted">
        © 2026 QUONTRA · Built by HAPPY KIRTANIA (India, West Bengal)
      </footer>
    </div>
  );
}
