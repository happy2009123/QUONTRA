"use client";

import { ArrowRight, Crown } from "lucide-react";
import { useToast } from "./Toast";

export function PremiumCard() {
  const toast = useToast();
  return (
    <div className="mx-3 mb-2 rounded-xl border border-gold/50 bg-gradient-to-b from-gold/10 via-gold/[0.03] to-transparent p-3.5 text-center">
      <Crown className="mx-auto h-7 w-7 text-gold" strokeWidth={1.75} />
      <div className="mt-1.5 text-sm font-semibold text-gold">Go Premium</div>
      <div className="mt-0.5 text-[11px] leading-snug text-muted">
        Unlock Advanced Features &amp; AI Pro
      </div>
      <button
        type="button"
        onClick={() =>
          toast.info("Premium plans launching soon — you're on the free Pro trial")
        }
        className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-gold px-3 py-2 text-xs font-semibold text-black transition-colors hover:bg-gold/90"
      >
        Upgrade Now
        <ArrowRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
