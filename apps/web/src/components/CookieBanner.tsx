"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Cookie } from "lucide-react";

const STORAGE_KEY = "quontra_cookie_consent";

type Consent = "accepted" | "essential-only";

export function CookieBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if (!window.localStorage.getItem(STORAGE_KEY)) setVisible(true);
    } catch {
      // storage blocked — stay hidden rather than nag on every render
    }
  }, []);

  const decide = (choice: Consent) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, choice);
    } catch {
      // ignore
    }
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div
      role="dialog"
      aria-label="Cookie consent"
      className="fixed inset-x-3 bottom-20 z-50 animate-fade-up rounded-xl border border-border bg-panel/95 p-4 shadow-[0_16px_48px_-12px_rgba(0,0,0,0.8)] backdrop-blur md:inset-x-auto md:right-4 md:bottom-4 md:max-w-md"
    >
      <div className="flex items-start gap-3">
        <Cookie className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-medium text-text">Cookies & local storage</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            QUONTRA uses strictly necessary cookies for authentication and local
            storage for your workspace preferences. No advertising trackers. See
            our{" "}
            <Link href="/privacy" className="text-gold underline-offset-2 hover:underline">
              Privacy Policy
            </Link>
            .
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={() => decide("accepted")}
              className="rounded bg-gold px-3.5 py-1.5 text-xs font-medium text-black transition-colors hover:bg-[#e6c04a]"
            >
              Accept
            </button>
            <button
              onClick={() => decide("essential-only")}
              className="rounded border border-border px-3.5 py-1.5 text-xs text-muted transition-colors hover:border-gold/50 hover:text-text"
            >
              Essential only
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
