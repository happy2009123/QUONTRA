"use client";

import { Suspense, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { requestPasswordReset, signIn } from "@/app/auth/actions";
import { supabaseConfigured } from "@/lib/supabase-browser";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [resetMsg, setResetMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [pending, startTransition] = useTransition();
  const next = searchParams.get("next") ?? "/dashboard";
  const reason = searchParams.get("reason");

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await signIn(formData);
      if (result?.error) {
        setError(result.error);
      } else {
        router.push(next);
        router.refresh();
      }
    });
  }

  function handleForgotPassword() {
    const emailInput = document.getElementById("email") as HTMLInputElement;
    const fd = new FormData();
    fd.set("email", emailInput.value);
    startTransition(async () => {
      const result = await requestPasswordReset(fd);
      if (result?.error) {
        setResetMsg({ text: result.error, isError: true });
      } else {
        setResetMsg({ text: result?.success ?? "", isError: false });
      }
    });
  }

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm animate-fade-in">
        <Link href="/" className="mb-8 block text-center text-2xl font-semibold text-gold">
          QUONTRA
        </Link>
        <div className="rounded-lg border border-border bg-panel p-6">
          <h1 className="text-lg font-medium">Sign in</h1>
          <p className="mt-1 text-sm text-muted">Access your trading intelligence workspace.</p>

          {reason && (
            <p className="mt-4 rounded border border-bear/40 bg-bear/10 px-3 py-2 text-xs text-bear">
              Session rejected by the backend: {reason}
            </p>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <input type="hidden" name="next" value={next} />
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
                autoComplete="current-password"
                className="w-full rounded border border-border bg-panel-2 px-3 py-2.5 text-sm outline-none transition-colors focus:border-gold"
                placeholder="••••••••"
              />
            </div>
            <div className="text-right">
              <button
                type="button"
                onClick={handleForgotPassword}
                className="text-[11px] text-muted hover:text-gold transition-colors"
              >
                Forgot password?
              </button>
            </div>

            {error && (
              <p className="rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
                {error}
              </p>
            )}
            {resetMsg && resetMsg.text && (
              <p className={`text-[11px] ${resetMsg.isError ? "text-muted" : "text-bull"}`}>
                {resetMsg.text}
              </p>
            )}

            <button
              type="submit"
              disabled={pending}
              className="w-full rounded bg-gold py-2.5 text-sm font-medium text-black transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {pending ? "Signing in…" : "Sign in"}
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
          No account?{" "}
          <Link
            href={`/register?next=${encodeURIComponent(next)}`}
            className="text-gold hover:underline"
          >
            Create one
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-muted">Loading…</div>}>
      <LoginForm />
    </Suspense>
  );
}
