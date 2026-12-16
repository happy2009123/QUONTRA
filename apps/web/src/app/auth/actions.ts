"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase";

export async function signOut() {
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {
    // unconfigured or already signed out - still leave the app
  }
  redirect("/login");
}

export async function getSession() {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    const user = data.user;
    if (!user) return null;
    return {
      id: user.id,
      email: user.email,
      user_metadata: user.user_metadata,
    };
  } catch {
    return null;
  }
}
