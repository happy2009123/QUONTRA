"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: "◧" },
  { href: "/chart", label: "Chart", icon: "◔" },
  { href: "/signals", label: "Signals", icon: "◈" },
  { href: "/backtest", label: "Backtest", icon: "⟳" },
  { href: "/paper", label: "Paper", icon: "◎" },
  { href: "/settings", label: "Settings", icon: "⚙" },
] as const;

export function AppNav() {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-1 p-3">
      {NAV_ITEMS.map((item) => {
        const active = pathname === item.href || pathname.startsWith(item.href + "/");
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex items-center gap-3 rounded px-3 py-2 text-sm transition-colors ${
              active
                ? "bg-panel-2 text-gold"
                : "text-muted hover:bg-panel-2 hover:text-text"
            }`}
          >
            <span className="w-4 text-center">{item.icon}</span>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function MobileNav() {
  const pathname = usePathname();
  const mobileItems = NAV_ITEMS.filter((i) =>
    ["/dashboard", "/chart", "/signals", "/paper", "/settings"].includes(i.href)
  );
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-panel/95 backdrop-blur md:hidden">
      {mobileItems.map((item) => {
        const active = pathname === item.href || pathname.startsWith(item.href + "/");
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[10px] transition-colors ${
              active ? "text-gold" : "text-muted"
            }`}
          >
            <span className="text-base leading-none">{item.icon}</span>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
