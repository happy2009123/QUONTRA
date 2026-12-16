"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { LogIn, UserPlus } from "lucide-react";
import { useToast } from "@/components/Toast";
import { Button, inputCls } from "@/components/ui";
import { LogoMark, Tagline, Wordmark } from "@/components/Logo";
import { getSupabaseBrowser, supabaseConfigured } from "@/lib/supabase-browser";

type Mode = "signin" | "signup" | "reset";

export default function LoginPage() {
  const router = useRouter();
  const toast = useToast();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const configured = supabaseConfigured();

  const submit = async () => {
    if (!configured) {
      toast.error("Authentication is not configured on this deployment.");
      return;
    }
    if (!email.trim()) {
      toast.error("Enter your email.");
      return;
    }
    if (mode !== "reset" && password.length < 6) {
      toast.error("Password must be at least 6 characters.");
      return;
    }
    setBusy(true);
    try {
      const supabase = getSupabaseBrowser();
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        toast.success("Signed in");
        router.push("/dashboard");
        router.refresh();
      } else if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        if (data.session) {
          toast.success("Account created");
          router.push("/dashboard");
          router.refresh();
        } else {
          toast.success("Account created - check your email to confirm, then sign in.");
          setMode("signin");
        }
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
        if (error) throw error;
        toast.success("Password reset email sent (check your inbox).");
        setMode("signin");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  };

  const title =
    mode === "signin" ? "Welcome back" : mode === "signup" ? "Create your account" : "Reset password";

  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-1">
          <LogoMark className="h-10 w-10" />
          <Wordmark className="mt-1" />
          <Tagline />
        </div>

        <div className="rounded-2xl border border-border bg-panel p-6">
          <div className="mb-4 flex rounded-lg border border-border bg-panel-2 p-1">
            {(["signin", "signup"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  mode === m
                    ? "bg-gold text-black"
                    : "text-muted hover:text-text"
                }`}
              >
                {m === "signin" ? "Sign in" : "Sign up"}
              </button>
            ))}
          </div>

          <h1 className="text-lg font-semibold">{title}</h1>
          {!configured && (
            <p className="mt-2 rounded-lg border border-gold/30 bg-gold/5 px-3 py-2 text-[11px] text-gold">
              Auth is not configured on this deployment - you can still browse as a guest.
            </p>
          )}
          <div className="mt-4 space-y-3">
            <label className="block">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                Email
              </div>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className={`${inputCls} w-full`}
                autoComplete="email"
              />
            </label>
            {mode !== "reset" && (
              <label className="block">
                <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                  Password
                </div>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !busy) void submit();
                  }}
                  placeholder="••••••••"
                  className={`${inputCls} w-full`}
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                />
              </label>
            )}
            <Button variant="gold" disabled={busy} onClick={() => void submit()} className="w-full">
              {mode === "signin" ? (
                <LogIn className="h-3.5 w-3.5" />
              ) : (
                <UserPlus className="h-3.5 w-3.5" />
              )}
              {busy
                ? "Please wait…"
                : mode === "signin"
                  ? "Sign in"
                  : mode === "signup"
                    ? "Create account"
                    : "Send reset email"}
            </Button>
          </div>

          <div className="mt-4 flex items-center justify-between text-[11px] text-muted">
            <button
              onClick={() => setMode(mode === "reset" ? "signin" : "reset")}
              className="hover:text-text"
            >
              {mode === "reset" ? "Back to sign in" : "Forgot password?"}
            </button>
            <Link href="/dashboard" className="hover:text-text">
              Continue as guest →
            </Link>
          </div>
        </div>

        <p className="mt-4 text-center text-[11px] text-muted">
          By continuing you agree to the{" "}
          <Link href="/terms" className="text-gold hover:underline">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="text-gold hover:underline">
            Privacy Policy
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
