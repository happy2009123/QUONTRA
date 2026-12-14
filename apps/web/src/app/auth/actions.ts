"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient, supabaseConfigured } from "@/lib/supabase";

export async function sendOtp(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();

  if (!email) {
    return { error: "Email is required." };
  }

  if (!supabaseConfigured()) {
    return { error: "Authentication isn't configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY." };
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithOtp({ email });
    if (error) {
      return { error: error.message };
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Failed to send code." };
  }

  return { success: `Code sent to ${email}. Check your inbox.` };
}

export async function verifyOtp(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const token = String(formData.get("token") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const next = String(formData.get("next") ?? "");
  const dest =
    next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  if (!email || !token) {
    return { error: "Email and code are required." };
  }

  if (!supabaseConfigured()) {
    return { error: "Authentication isn't configured." };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
    if (error) {
      return { error: error.message };
    }
    if (name && data.user) {
      await supabase.auth.updateUser({ data: { display_name: name || email.split("@")[0] } });
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Verification failed." };
  }

  redirect(dest);
}

export async function signOut() {
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {
    // ignore — still send the user to login
  }
  redirect("/login");
}

export async function getSession() {
  if (!supabaseConfigured()) return null;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user;
  } catch {
    return null;
  }
}
