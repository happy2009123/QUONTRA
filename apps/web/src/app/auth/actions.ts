"use server";

import { redirect } from "next/navigation";

export async function signOut() {
  redirect("/dashboard");
}

export async function getSession() {
  return {
    id: "guest",
    email: "guest@quontra.local",
    user_metadata: { display_name: "Trader" },
  };
}
