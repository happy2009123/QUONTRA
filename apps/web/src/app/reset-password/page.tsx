"use client";

import { Suspense, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { resetPassword } from "@/app/auth/actions";
import { supabaseConfigured } from "@/lib/supabase-browser";

function ResetPasswordForm() {
  const router = useRouter();
  useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await resetPassword(formData);
      if (result?.error) {
        setError(result.error);
      } else {
        router.push("/dashboard");
        router.refresh();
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
          <h1 className="text-lg font-medium">Reset password</h1>
          <p className="mt-1 text-sm text-muted">Choose a new password for your account.</p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="password" className="mb-1.5 block text-xs uppercase tracking-wide text-muted">
                New password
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
            <div>
              <label htmlFor="confirm" className="mb-1.5 block text-xs uppercase tracking-wide text-muted">
                Confirm password
              </label>
              <input
                id="confirm"
                name="confirm"
                type="password"
                required
                autoComplete="new-password"
                className="w-full rounded border border-border bg-panel-2 px-3 py-2.5 text-sm outline-none transition-colors focus:border-gold"
                placeholder="••••••••"
              />
            </div>

            {error && (
              <p className="rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={pending}
              className="w-full rounded bg-gold py-2.5 text-sm font-medium text-black transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {pending ? "Updating…" : "Update password"}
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
          <Link href="/login" className="text-gold hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-muted">Loading…</div>}>
      <ResetPasswordForm />
    </Suspense>
  );
}
