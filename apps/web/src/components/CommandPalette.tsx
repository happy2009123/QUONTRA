"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  FlaskConical,
  Gauge,
  LayoutDashboard,
  Megaphone,
  Radio,
  Search,
  Settings2,
  ShieldCheck,
  Wallet,
  CandlestickChart,
  Keyboard,
} from "lucide-react";
import { fetchInstruments, fetchStrategies } from "@/lib/api";
import type { Market } from "@/lib/types";

const RECENT_KEY = "quontra_palette_recent";
const INSTRUMENTS_TTL_MS = 10 * 60_000;

type Cmd = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
};

const PAGE_DEFS: { href: string; label: string; icon: ReactNode }[] = [
  { href: "/dashboard", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
  { href: "/chart", label: "Chart", icon: <CandlestickChart className="h-4 w-4" /> },
  { href: "/signals", label: "Signals", icon: <Radio className="h-4 w-4" /> },
  { href: "/screener", label: "Screener", icon: <Gauge className="h-4 w-4" /> },
  { href: "/backtest", label: "Backtest", icon: <FlaskConical className="h-4 w-4" /> },
  { href: "/paper", label: "Paper trading", icon: <Wallet className="h-4 w-4" /> },
  { href: "/settings", label: "Settings", icon: <Settings2 className="h-4 w-4" /> },
  { href: "/admin", label: "Admin console", icon: <ShieldCheck className="h-4 w-4" /> },
];

// -------------------------------------------------- cached catalog lookups
type SymbolEntry = { market: Market; symbol: string; display: string };

let symbolsPromise: Promise<SymbolEntry[]> | null = null;
let symbolsLoadedAt = 0;

function loadSymbols(): Promise<SymbolEntry[]> {
  if (symbolsPromise && Date.now() - symbolsLoadedAt < INSTRUMENTS_TTL_MS) {
    return symbolsPromise;
  }
  symbolsPromise = Promise.all(
    (["crypto", "india", "forex", "indices"] as Market[]).map((m) =>
      fetchInstruments(m)
        .then((r) =>
          r.instruments.map((i) => ({ market: m, symbol: i.symbol, display: i.display }))
        )
        .catch(() => [] as SymbolEntry[])
    )
  ).then((groups) => {
    symbolsLoadedAt = Date.now();
    return groups.flat();
  });
  return symbolsPromise;
}

let strategiesPromise: Promise<{ key: string; name: string }[]> | null = null;

function loadStrategies(): Promise<{ key: string; name: string }[]> {
  if (!strategiesPromise) {
    strategiesPromise = fetchStrategies()
      .then((r) => r.strategies.map((s) => ({ key: s.key, name: s.name })))
      .catch(() => []);
  }
  return strategiesPromise;
}

function score(q: string, label: string, hint?: string): number {
  const l = label.toLowerCase();
  const h = (hint ?? "").toLowerCase();
  if (l === q) return 0;
  if (l.startsWith(q)) return 1;
  if (h.startsWith(q)) return 2;
  if (l.includes(q)) return 3;
  if (h.includes(q)) return 4;
  if (l.split(/[\s:/-]+/).some((w) => w.startsWith(q))) return 5;
  return -1;
}

const SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: "Ctrl / ⌘ + K", desc: "Open command palette" },
  { keys: "/", desc: "Open command palette" },
  { keys: "?", desc: "Show this shortcut sheet" },
  { keys: "Esc", desc: "Close overlays" },
  { keys: "[  ]", desc: "Chart: previous / next timeframe" },
  { keys: "Space", desc: "Chart: play / pause bar replay" },
  { keys: "←  →", desc: "Chart: step replay one bar" },
  { keys: "R", desc: "Chart: reset replay" },
  { keys: "Shift + 1 / 2 / 4", desc: "Chart layout: single / dual / quad" },
];

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"search" | "shortcuts">("search");
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const [symbols, setSymbols] = useState<SymbolEntry[]>([]);
  const [strategies, setStrategies] = useState<{ key: string; name: string }[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const show = useCallback((v: "search" | "shortcuts") => {
    setView(v);
    setQ("");
    setCursor(0);
    setOpen(true);
    setRecent(() => {
      try {
        return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      } catch {
        return [];
      }
    });
    void loadSymbols().then(setSymbols);
    void loadStrategies().then(setStrategies);
    setTimeout(() => inputRef.current?.focus(), 10);
  }, []);

  // ------------------------------------------------------- global hotkeys
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        Boolean(target) &&
        (target!.tagName === "INPUT" ||
          target!.tagName === "TEXTAREA" ||
          target!.tagName === "SELECT" ||
          target!.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show("search");
        return;
      }
      if (e.key === "Escape") {
        setOpen(false);
        return;
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      // bare "/" is owned by the chart page's symbol search — keep only "?"
      if (e.key === "?") {
        e.preventDefault();
        show("shortcuts");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const remember = useCallback((id: string) => {
    setRecent((prev) => {
      const next = [id, ...prev.filter((x) => x !== id)].slice(0, 6);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  const commands = useMemo<Cmd[]>(() => {
    const pages: Cmd[] = PAGE_DEFS.map((p) => ({
      id: `page:${p.href}`,
      group: "Pages",
      label: p.label,
      hint: p.href,
      icon: p.icon,
      run: () => {
        remember(`page:${p.href}`);
        router.push(p.href);
        setOpen(false);
      },
    }));
    const actions: Cmd[] = [
      {
        id: "action:alert",
        group: "Actions",
        label: "Create price alert",
        hint: "signals → alerts",
        icon: <Bell className="h-4 w-4" />,
        run: () => {
          router.push("/signals");
          setOpen(false);
        },
      },
      {
        id: "action:broadcast",
        group: "Actions",
        label: "Broadcast to all users",
        hint: "admin",
        icon: <Megaphone className="h-4 w-4" />,
        run: () => {
          router.push("/admin");
          setOpen(false);
        },
      },
      {
        id: "action:shortcuts",
        group: "Actions",
        label: "Keyboard shortcuts",
        hint: "?",
        icon: <Keyboard className="h-4 w-4" />,
        run: () => setView("shortcuts"),
      },
    ];
    const symbolCmds: Cmd[] = symbols.map((s) => ({
      id: `sym:${s.market}:${s.symbol}`,
      group: "Symbols",
      label: s.symbol,
      hint: s.display,
      icon: <CandlestickChart className="h-4 w-4" />,
      run: () => {
        remember(`sym:${s.market}:${s.symbol}`);
        router.push(`/chart?market=${s.market}&symbol=${encodeURIComponent(s.symbol)}`);
        setOpen(false);
      },
    }));
    const strategyCmds: Cmd[] = strategies.map((s) => ({
      id: `strat:${s.key}`,
      group: "Strategies",
      label: s.name,
      hint: s.key,
      icon: <FlaskConical className="h-4 w-4" />,
      run: () => {
        remember(`strat:${s.key}`);
        router.push(`/chart?strategy=${s.key}`);
        setOpen(false);
      },
    }));
    return [...pages, ...actions, ...symbolCmds, ...strategyCmds];
  }, [symbols, strategies, router, remember]);

  const results = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) {
      const recentCmds = recent
        .map((id) => commands.find((c) => c.id === id))
        .filter((c): c is Cmd => Boolean(c));
      const pages = commands.filter((c) => c.group === "Pages");
      const seen = new Set(recentCmds.map((c) => c.id));
      return [...recentCmds, ...pages.filter((p) => !seen.has(p.id))];
    }
    return commands
      .map((c) => ({ c, s: score(query, c.label, c.hint) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => a.s - b.s)
      .slice(0, 30)
      .map((x) => x.c);
  }, [q, commands, recent]);

  useEffect(() => {
    setCursor(0);
  }, [q, view]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${cursor}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [cursor, open, results.length]);

  const onKeyList = (e: ReactKeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      results[cursor]?.run();
    }
  };

  if (!open) return null;

  return (
    <div
      data-palette-overlay
      className="fixed inset-0 z-[80] flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="w-full max-w-xl overflow-hidden rounded-xl border border-border bg-panel shadow-[0_24px_60px_rgba(0,0,0,0.6)]">
        {view === "search" ? (
          <>
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="h-4 w-4 shrink-0 text-muted" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={onKeyList}
                placeholder="Search pages, symbols, strategies…"
                className="h-11 w-full bg-transparent text-sm text-text outline-none placeholder:text-muted/70"
              />
              <kbd className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted">
                esc
              </kbd>
            </div>
            <div ref={listRef} className="max-h-[50vh] overflow-y-auto py-1.5">
              {results.length === 0 && (
                <div className="px-4 py-6 text-center text-sm text-muted">
                  No matches for “{q}”
                </div>
              )}
              {results.map((c, i) => {
                const header = i === 0 || results[i - 1].group !== c.group ? c.group : null;
                return (
                  <div key={c.id}>
                    {header && (
                      <div className="px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted/70">
                        {header}
                      </div>
                    )}
                    <button
                      data-idx={i}
                      onMouseEnter={() => setCursor(i)}
                      onClick={() => c.run()}
                      className={`flex w-full items-center gap-3 px-4 py-2 text-left text-sm ${
                        i === cursor ? "bg-panel-2 text-text" : "text-muted"
                      }`}
                    >
                      <span className={i === cursor ? "text-gold" : "text-muted"}>{c.icon}</span>
                      <span className="truncate">{c.label}</span>
                      {c.hint && (
                        <span className="ml-auto shrink-0 font-mono text-[10px] text-muted">
                          {c.hint}
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-3 border-t border-border px-4 py-1.5 text-[10px] text-muted">
              <span>↑↓ navigate</span>
              <span>↵ open</span>
              <span className="ml-auto">QUONTRA command palette</span>
            </div>
          </>
        ) : (
          <div className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">Keyboard shortcuts</span>
              <button
                onClick={() => setView("search")}
                className="rounded border border-border px-2 py-1 text-[10px] text-muted hover:text-text"
              >
                back to search
              </button>
            </div>
            <div className="space-y-1.5">
              {SHORTCUTS.map((s) => (
                <div
                  key={s.keys}
                  className="flex items-center justify-between rounded-lg border border-border bg-panel-2 px-3 py-2"
                >
                  <span className="text-sm text-muted">{s.desc}</span>
                  <kbd className="rounded border border-border bg-panel px-2 py-0.5 font-mono text-[11px] text-text">
                    {s.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
