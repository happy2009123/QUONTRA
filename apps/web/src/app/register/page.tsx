"use client";

import { Suspense, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, ArrowLeft, Mail } from "lucide-react";
import { sendOtp, verifyOtp } from "@/app/auth/actions";
import { LogoMark, Wordmark } from "@/components/Logo";
import { supabaseConfigured } from "@/lib/supabase-browser";

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [step, setStep] = useState<"email" | "otp">("email");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const next = searchParams.get("next") ?? "/dashboard";

  function handleSendOtp(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await sendOtp(formData);
      if (result?.error) {
        setError(result.error);
      } else {
        setEmail(String(formData.get("email") ?? ""));
        setName(String(formData.get("name") ?? ""));
        setSuccess(result?.success ?? null);
        setStep("otp");
      }
    });
  }

  function handleVerifyOtp(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await verifyOtp(formData);
      if (result?.error) {
        setError(result.error);
      } else {
        router.push(next);
        router.refresh();
      }
    });
  }

  function handleBack() {
    setStep("email");
    setError(null);
    setSuccess(null);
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
          {step === "email" ? (
            <>
              <h1 className="text-lg font-medium">Create account</h1>
              <p className="mt-1 text-sm text-muted">Enter your details to get started.</p>

              <form onSubmit={handleSendOtp} className="mt-6 space-y-4">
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
                    value={name}
                    onChange={(e) => setName(e.target.value)}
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
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded border border-border bg-panel-2 px-3 py-2.5 text-sm outline-none transition-colors focus:border-gold"
                    placeholder="you@example.com"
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
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-gold py-2.5 text-sm font-medium text-black transition-colors hover:bg-gold/90 disabled:opacity-50"
                >
                  {pending && <Loader2 className="h-4 w-4 animate-spin" />}
                  {pending ? "Sending…" : "Send verification code"}
                </button>
              </form>
            </>
          ) : (
            <>
              <h1 className="text-lg font-medium">Enter code</h1>
              <p className="mt-1 text-sm text-muted">
                We sent a 6-digit code to <span className="text-gold">{email}</span>.
              </p>

              <form onSubmit={handleVerifyOtp} className="mt-6 space-y-4">
                <input type="hidden" name="email" value={email} />
                <input type="hidden" name="name" value={name} />
                <input type="hidden" name="next" value={next} />
                <div>
                  <label htmlFor="token" className="mb-1.5 block text-xs uppercase tracking-wide text-muted">
                    Verification code
                  </label>
                  <input
                    id="token"
                    name="token"
                    type="text"
                    required
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    autoComplete="one-time-code"
                    className="w-full rounded border border-border bg-panel-2 px-3 py-2.5 text-center font-mono text-lg tracking-[0.3em] outline-none transition-colors focus:border-gold"
                    placeholder="000000"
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
                  {pending ? "Verifying…" : "Verify & create account"}
                </button>
              </form>

              <div className="mt-4 flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleBack}
                  className="flex items-center gap-1 text-[11px] text-muted hover:text-gold transition-colors"
                >
                  <ArrowLeft className="h-3 w-3" /> Back
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep("email");
                    setError(null);
                    setSuccess(null);
                  }}
                  className="flex items-center gap-1 text-[11px] text-muted hover:text-gold transition-colors"
                >
                  <Mail className="h-3 w-3" /> Change email
                </button>
              </div>
            </>
          )}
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
