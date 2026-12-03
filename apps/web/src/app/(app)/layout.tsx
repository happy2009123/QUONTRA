import { redirect } from "next/navigation";
import { getSession, signOut } from "@/app/auth/actions";
import { AppNav, MobileNav } from "@/components/nav";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSession();
  if (!user) redirect("/login");

  const name =
    (user.user_metadata?.display_name as string | undefined) ??
    (user.email ?? "Trader");

  return (
    <div className="flex h-dvh overflow-hidden">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-border bg-panel md:flex">
        <div className="flex items-center gap-2 border-b border-border px-4 py-4">
          <span className="text-lg font-semibold tracking-tight text-gold">QUONTRA</span>
        </div>
        <AppNav />
        <form action={signOut} className="mt-auto border-t border-border p-3">
          <div className="mb-2 truncate px-2 text-xs text-muted" title={name}>
            {name}
          </div>
          <button
            type="submit"
            className="w-full rounded border border-border px-2 py-1.5 text-left text-sm text-muted transition-colors hover:border-bear/50 hover:text-bear"
          >
            Sign out
          </button>
        </form>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-border bg-panel px-4 py-3 md:hidden">
          <span className="text-lg font-semibold tracking-tight text-gold">QUONTRA</span>
          <form action={signOut}>
            <button type="submit" className="text-xs text-muted hover:text-bear">
              Sign out
            </button>
          </form>
        </header>

        <main className="min-h-0 flex-1 animate-fade-in overflow-y-auto pb-16 md:pb-0">
          {children}
        </main>

        <MobileNav />
      </div>
    </div>
  );
}
