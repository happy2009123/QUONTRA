"use client";

import { createBrowserClient } from "@supabase/ssr";

const FALLBACK_URL = "http://localhost:54321";
const FALLBACK_KEY = "anon";

export function supabaseConfigured(): boolean {
  const u = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const k = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return Boolean(u && u.trim().length > 0 && k && k.trim().length > 0);
}

export function getSupabaseBrowser() {
  const u = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const k = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return createBrowserClient(
    u && u.trim().length > 0 ? u.trim() : FALLBACK_URL,
    k && k.trim().length > 0 ? k.trim() : FALLBACK_KEY
  );
}

export async function getAccessToken(): Promise<string | null> {
  if (!supabaseConfigured()) return null;
  try {
    const supabase = getSupabaseBrowser();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function refreshAccessToken(): Promise<string | null> {
  if (!supabaseConfigured()) return null;
  try {
    const supabase = getSupabaseBrowser();
    const {
      data: { session },
    } = await supabase.auth.refreshSession();
    return session?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  if (!supabaseConfigured()) return;
  try {
    await getSupabaseBrowser().auth.signOut({ scope: "local" });
  } catch {
    // best-effort cleanup — cookies may already be gone
  }
}
