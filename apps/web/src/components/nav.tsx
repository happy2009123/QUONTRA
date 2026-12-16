"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Brain,
  CandlestickChart,
  FlaskConical,
  Gauge,
  Landmark,
  LayoutDashboard,
  Radio,
  Settings2,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from "lucide-react";

type NavItem = { href: string; label: string; icon: LucideIcon };

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Terminal",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/intel", label: "Intelligence", icon: Brain },
      { href: "/chart", label: "Chart", icon: CandlestickChart },
      { href: "/signals", label: "Signals", icon: Radio },
    ],
  },
  {
    label: "Research",
    items: [
      { href: "/screener", label: "Screener", icon: Gauge },
      { href: "/backtest", label: "Backtest", icon: FlaskConical },
      { href: "/mt5", label: "MT5", icon: Landmark },
      { href: "/paper", label: "Paper", icon: Wallet },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/settings", label: "Settings", icon: Settings2 },
      { href: "/admin", label: "Admin", icon: ShieldCheck },
    ],
  },
];

const ALL_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(href + "/");
}

export function AppNav() {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-5 px-3 py-4">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <div className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted/70">
            {group.label}
          </div>
          <div className="flex flex-col gap-0.5">
            {group.items.map((item) => {
              const active = isActive(pathname, item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`group relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                    active
                      ? "bg-panel-2 font-medium text-gold"
                      : "text-muted hover:bg-panel-2/60 hover:text-text"
                  }`}
                >
                  {active && (
                    <span className="absolute -left-3 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r-full bg-gold" />
                  )}
                  <Icon
                    className={`h-4 w-4 shrink-0 ${active ? "text-gold" : "text-muted/80 group-hover:text-text"}`}
                    strokeWidth={1.75}
                  />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

export function MobileNav() {
  const pathname = usePathname();
  const mobileItems = ALL_ITEMS.filter((i) =>
    ["/dashboard", "/intel", "/chart", "/signals", "/paper", "/settings"].includes(i.href)
  );
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      {mobileItems.map((item) => {
        const active = isActive(pathname, item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex flex-1 flex-col items-center gap-1 py-2.5 text-[10px] transition-colors ${
              active ? "text-gold" : "text-muted"
            }`}
          >
            <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
