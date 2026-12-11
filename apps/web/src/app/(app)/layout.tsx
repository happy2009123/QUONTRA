import { redirect } from "next/navigation";
import { LogOut } from "lucide-react";
import { getSession, signOut } from "@/app/auth/actions";
import { LogoMark, Tagline, Wordmark } from "@/components/Logo";
import { AppNav, MobileNav } from "@/components/nav";
import { CommandPalette } from "@/components/CommandPalette";
import { NotificationBridge } from "@/components/NotificationBridge";
import { TopBar } from "@/components/TopBar";
import { PremiumCard } from "@/components/PremiumCard";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSession();
  if (!user) redirect("/login");

  const name =
    (user.user_metadata?.display_name as string | undefined) ??
    (user.email ?? "Trader");
  const initial = (name.trim().charAt(0) || "T").toUpperCase();

  return (
    <div className="flex h-dvh overflow-hidden">
      <NotificationBridge />
      <CommandPalette />
      <aside className="hidden w-52 shrink-0 flex-col border-r border-border bg-panel md:flex">
        <div className="flex flex-col items-start gap-1 border-b border-border px-4 py-4">
          <LogoMark className="h-9 w-9" />
          <Wordmark className="mt-1" />
          <Tagline />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <AppNav />
        </div>

        <PremiumCard />

        <form action={signOut} className="border-t border-border p-3">
          <div className="flex items-center gap-2.5 px-1 py-1">
            <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-bull/15 text-xs font-semibold text-bull ring-1 ring-bull/40">
              {initial}
              <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-panel bg-bull" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-text" title={name}>
                {name}
              </div>
              <div className="truncate text-[10px] text-muted" title={user.email ?? ""}>
                {user.email ?? "Signed in"}
              </div>
            </div>
            <button
              type="submit"
              className="rounded-lg border border-border p-1.5 text-muted transition-colors hover:border-bear/50 hover:text-bear"
              title="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-border bg-panel px-4 py-3 md:hidden">
          <div className="flex items-center gap-2.5">
            <LogoMark className="h-8 w-8" />
            <div>
              <Wordmark />
              <div className="block">
                <Tagline />
              </div>
            </div>
          </div>
          <form action={signOut}>
            <button
              type="submit"
              className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted hover:text-bear"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </form>
        </header>

        <TopBar className="hidden md:flex" />

        <main className="min-h-0 flex-1 animate-fade-in overflow-y-auto pb-16 md:pb-0">
          {children}
        </main>

        <MobileNav />
      </div>
    </div>
  );
}
