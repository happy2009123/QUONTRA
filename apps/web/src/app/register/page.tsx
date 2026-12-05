"use client";

import { Suspense, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { signUp } from "@/app/auth/actions";
import { LogoMark, Wordmark } from "@/components/Logo";
import { supabaseConfigured } from "@/lib/supabase-browser";

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const next = searchParams.get("next") ?? "/dashboard";

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await signUp(formData);
      if (result?.error) {
        setError(result.error);
      } else if (result?.success) {
        setSuccess(result.success);
      } else {
        router.push(next);
        router.refresh();
      }
    });
  }

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm animate-fade-in">
        <Link href="/" className="mb-8 flex flex-col items-center gap-3">
          <LogoMark className="h-11 w-11" />
          <span className="flex flex-col items-center">
            <Wordmark className="text-lg" />
            <span className="mt-1 text-[10px] font-medium uppercase tracking-[0.2em] text-gold/70">
              AI trading intelligence
            </span>
          </span>
        </Link>
        <div className="rounded-xl border border-border bg-panel p-6 shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset]">
          <h1 className="text-lg font-medium">Create account</h1>
          <p className="mt-1 text-sm text-muted">Start with a free paper-trading workspace.</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <input type="hidden" name="next" value={next} />
            <div>
              <label htmlFor="name" className="mb-1.5 block text-xs uppercase tracking-wide text-muted">
                Name
              </label>
              <input
                id="name"
                name="name"
                type="text"
                autoComplete="name"
                className="w-full rounded border border-border bg-panel-2 px-3 py-2.5 text-sm outline-none transition-colors focus:border-gold"
                placeholder="Your name"
              />
            </div>
            <div>
              <label htmlFor="email" className="mb-1.5 block text-xs uppercase tracking-wide text-muted">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                required
                autoComplete="email"
                className="w-full rounded border border-border bg-panel-2 px-3 py-2.5 text-sm outline-none transition-colors focus:border-gold"
                placeholder="you@example.com"
              />
            </div>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-xs uppercase tracking-wide text-muted">
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                className="w-full rounded border border-border bg-panel-2 px-3 py-2.5 text-sm outline-none transition-colors focus:border-gold"
                placeholder="Min. 8 characters"
              />
            </div>

            {error && (
              <p className="rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
                {error}
              </p>
            )}
            {success && (
              <p className="rounded border border-bull/40 bg-bull/10 px-3 py-2 text-sm text-bull">
                {success}
              </p>
            )}

            <button
              type="submit"
              disabled={pending}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-gold py-2.5 text-sm font-medium text-black transition-colors hover:bg-gold/90 disabled:opacity-50"
            >
              {pending && <Loader2 className="h-4 w-4 animate-spin" />}
              {pending ? "Creating…" : "Create account"}
            </button>
          </form>
        </div>
        {!supabaseConfigured() && (
          <p className="mt-4 rounded border border-gold/40 bg-gold/10 px-3 py-2 text-center text-xs text-gold">
            Authentication isn&apos;t configured. Set NEXT_PUBLIC_SUPABASE_URL and
            NEXT_PUBLIC_SUPABASE_ANON_KEY on Vercel, then redeploy.
          </p>
        )}
        <p className="mt-4 text-center text-sm text-muted">
          Already registered?{" "}
          <Link
            href={`/login?next=${encodeURIComponent(next)}`}
            className="text-gold hover:underline"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-muted">Loading…</div>}>
      <RegisterForm />
    </Suspense>
  );
}
