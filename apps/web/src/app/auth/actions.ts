"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient, supabaseConfigured } from "@/lib/supabase";

export async function signIn(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = String(formData.get("next") ?? "");
  const dest =
    next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  if (!email || !password) {
    return { error: "Email and password are required." };
  }

  if (!supabaseConfigured()) {
    return { error: "Authentication isn't configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY." };
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      return { error: error.message };
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Sign-in failed." };
  }

  redirect(dest);
}

export async function requestPasswordReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();

  if (!email) {
    return { error: "Email is required." };
  }

  if (!supabaseConfigured()) {
    return { error: "Authentication isn't configured." };
  }

  try {
    const supabase = await createClient();
    const origin = (await headers()).get("origin") ?? "";
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${origin}/reset-password`,
    });
    if (error) {
      return { error: error.message };
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't send reset link." };
  }

  return { success: "Password reset link sent — check your email." };
}

export async function resetPassword(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (password.length < 8) {
    return { error: "Password must be at least 8 characters." };
  }
  if (password !== confirm) {
    return { error: "Passwords do not match." };
  }

  if (!supabaseConfigured()) {
    return { error: "Authentication isn't configured." };
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      return { error: error.message };
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't update password." };
  }

  redirect("/dashboard");
}

export async function signUp(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const next = String(formData.get("next") ?? "");
  const dest =
    next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  if (!email || !password) {
    return { error: "Email and password are required." };
  }
  if (password.length < 8) {
    return { error: "Password must be at least 8 characters." };
  }

  if (!supabaseConfigured()) {
    return { error: "Authentication isn't configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY." };
  }

  let session = false;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { display_name: name || email.split("@")[0] } },
    });
    if (error) {
      return { error: error.message };
    }
    session = Boolean(data.session);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Sign-up failed." };
  }

  if (session) {
    redirect(dest);
  }
  return { success: "Check your email to confirm your account." };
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
