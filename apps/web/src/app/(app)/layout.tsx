import { redirect } from "next/navigation";
import { LogOut } from "lucide-react";
import { getSession, signOut } from "@/app/auth/actions";
import { LogoMark, Wordmark } from "@/components/Logo";
import { AppNav, MobileNav } from "@/components/nav";
import { TopBar } from "@/components/TopBar";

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
      <aside className="hidden w-56 shrink-0 flex-col border-r border-border bg-panel md:flex">
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-4">
          <LogoMark className="h-8 w-8" />
          <div className="min-w-0">
            <Wordmark />
            <div className="text-[9px] font-medium uppercase tracking-[0.18em] text-gold/70">
              Trading intelligence
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <AppNav />
        </div>

        <form action={signOut} className="border-t border-border p-3">
          <div className="mb-1.5 flex items-center gap-2.5 px-2 py-1.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-gold/40 bg-gold/10 text-xs font-semibold text-gold">
              {initial}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-text" title={name}>
                {name}
              </div>
              <div className="truncate text-[10px] text-muted" title={user.email ?? ""}>
                {user.email ?? "Signed in"}
              </div>
            </div>
          </div>
          <button
            type="submit"
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-border px-2 py-1.5 text-xs text-muted transition-colors hover:border-bear/50 hover:text-bear"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </form>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-border bg-panel px-4 py-2.5 md:hidden">
          <div className="flex items-center gap-2">
            <LogoMark className="h-7 w-7" />
            <Wordmark />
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
