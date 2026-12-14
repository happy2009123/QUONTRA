"use server";

import { redirect } from "next/navigation";
import { createClient, supabaseConfigured } from "@/lib/supabase";

const PUBLIC_PASSWORD = "quontra-public-access";

export async function simpleLogin(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const next = String(formData.get("next") ?? "");
  const dest =
    next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  if (!email || !email.includes("@")) {
    return { error: "Enter a valid email." };
  }

  if (!supabaseConfigured()) {
    return { error: "Authentication isn't configured." };
  }

  try {
    const supabase = await createClient();

    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password: PUBLIC_PASSWORD,
    });

    if (signInError) {
      const { error: signUpError } = await supabase.auth.signUp({
        email,
        password: PUBLIC_PASSWORD,
        options: { data: { display_name: name || email.split("@")[0] } },
      });
      if (signUpError) {
        return { error: signUpError.message };
      }
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Sign-in failed." };
  }

  redirect(dest);
}

export async function signOut() {
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {
    // ignore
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
