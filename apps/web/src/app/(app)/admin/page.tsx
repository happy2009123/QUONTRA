"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  BellRing,
  Megaphone,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useToast } from "@/components/Toast";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  SkeletonRows,
  StatusDot,
  inputCls,
} from "@/components/ui";
import {
  ApiError,
  fetchAdminActivity,
  fetchAdminAlerts,
  fetchAdminNotifications,
  fetchAdminOverview,
  fetchAdminUsers,
  sendBroadcast,
  type AdminNotification,
  type AdminOverview,
  type AdminUser,
} from "@/lib/api";
import type { Alert } from "@/lib/api";
import { fmtTime } from "@/lib/format";

type Tab = "overview" | "users" | "alerts" | "activity" | "broadcast";

const TABS: Tab[] = ["overview", "users", "alerts", "activity", "broadcast"];

export default function AdminPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("overview");
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [activity, setActivity] = useState<Record<string, unknown>[] | null>(null);
  const [notifications, setNotifications] = useState<AdminNotification[] | null>(null);

  const [bcTitle, setBcTitle] = useState("");
  const [bcBody, setBcBody] = useState("");
  const [bcBusy, setBcBusy] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const o = await fetchAdminOverview();
      setOverview(o);
      setDenied(false);
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setDenied(true);
      else setError(e instanceof Error ? e.message : "Failed to load admin overview");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const loadedRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    if (denied || loadedRef.current[tab]) return;
    if (tab === "users") {
      loadedRef.current[tab] = true;
      void fetchAdminUsers(1, 50)
        .then((r) => setUsers(r.users))
        .catch((e) => {
          loadedRef.current[tab] = false;
          setError(e instanceof Error ? e.message : "Failed to load users");
        });
    } else if (tab === "alerts") {
      loadedRef.current[tab] = true;
      void fetchAdminAlerts(100)
        .then((r) => setAlerts(r.alerts))
        .catch((e) => {
          loadedRef.current[tab] = false;
          setError(e instanceof Error ? e.message : "Failed to load alerts");
        });
    } else if (tab === "activity") {
      loadedRef.current[tab] = true;
      void Promise.all([fetchAdminActivity(100), fetchAdminNotifications(100)])
        .then(([a, n]) => {
          setActivity(a.activity);
          setNotifications(n.notifications);
        })
        .catch((e) => {
          loadedRef.current[tab] = false;
          setError(e instanceof Error ? e.message : "Failed to load activity");
        });
    }
  }, [tab, denied]);

  const handleBroadcast = async () => {
    if (!bcTitle.trim()) {
      toast.error("Broadcast needs a title");
      return;
    }
    setBcBusy(true);
    try {
      const r = await sendBroadcast({ title: bcTitle.trim(), body: bcBody.trim() });
      toast.success(`Broadcast delivered to ${r.delivered} user${r.delivered === 1 ? "" : "s"}`);
      setBcTitle("");
      setBcBody("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Broadcast failed");
    } finally {
      setBcBusy(false);
    }
  };

  if (denied) {
    return (
      <div className="space-y-4 p-4 md:p-6">
        <PageHeader
          eyebrow="Platform"
          title="Admin"
          description="Restricted area"
        />
        <Card>
          <EmptyState
            icon={<ShieldCheck className="h-4 w-4" />}
            title="Access denied"
            description="Your account is not on the ADMIN_EMAILS allowlist. Set the ADMIN_EMAILS environment variable on the backend (comma-separated emails) to grant access."
          />
        </Card>
      </div>
    );
  }

  const counts = overview?.counts ?? {};
  const num = (k: string) => {
    const v = counts[k];
    return v == null ? "—" : String(v);
  };

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        eyebrow="Platform"
        title="Admin"
        description="Platform health, users, alerts and broadcasts"
        actions={
          <div className="flex flex-wrap rounded-lg border border-border bg-panel p-1">
            {TABS.map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                  tab === t
                    ? "bg-gold text-black shadow-[0_1px_3px_rgba(0,0,0,0.4)]"
                    : "text-muted hover:text-text"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        }
      />

      {error && (
        <div className="rounded-lg border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
          {error}
        </div>
      )}

      {overview && !overview.access.open && (
        <div className="rounded-lg border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-gold">
          Locked to {overview.access.allowlist.join(", ")} · viewing as{" "}
          {overview.user.email ?? overview.user.id}
        </div>
      )}

      {loading && !overview && <SkeletonRows rows={4} />}

      {tab === "overview" && overview && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            <StatCard label="Users" value={num("profiles")} />
            <StatCard label="Signals (all / 24h)" value={`${num("signals")} / ${num("signals_24h")}`} />
            <StatCard
              label="Alerts active / fired"
              value={`${overview.alerts.active} / ${overview.alerts.triggered}`}
            />
            <StatCard label="Live monitors" value={String(overview.monitors_active)} />
            <StatCard
              label="Notifications (all / 24h)"
              value={`${num("notification_events")} / ${num("notifications_24h")}`}
            />
            <StatCard
              label="Activity (all / 24h)"
              value={`${num("activity_feed")} / ${num("activity_24h")}`}
            />
            <StatCard label="Backtests" value={num("backtest_runs")} />
            <StatCard label="Paper accounts" value={num("paper_accounts")} />
          </div>

          <Card title="Services">
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(overview.services).map(([k, v]) => {
                const s = String(v);
                const tone = /error|failed|unavailable/i.test(s)
                  ? "bear"
                  : /not configured/i.test(s)
                    ? "gold"
                    : "bull";
                return (
                  <div
                    key={k}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-panel-2 px-3 py-2"
                  >
                    <span className="text-xs text-muted">{k}</span>
                    <span className="flex items-center gap-1.5">
                      <StatusDot tone={tone as "bull" | "bear" | "gold"} />
                      <span className="font-mono text-xs">{s}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {tab === "users" && (
        <Card title="Registered users">
          {users === null ? (
            <SkeletonRows rows={5} />
          ) : users.length === 0 ? (
            <EmptyState
              icon={<Users className="h-4 w-4" />}
              title="No users yet"
              description="Accounts appear here as soon as they register."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted">
                    <th className="py-2 pr-4">Email</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Provider</th>
                    <th className="py-2 pr-4">Created</th>
                    <th className="py-2 pr-4">Last sign-in</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="border-b border-border/60 last:border-0">
                      <td className="py-2.5 pr-4 font-medium">{u.email ?? u.id.slice(0, 8)}</td>
                      <td className="py-2.5 pr-4">
                        <Badge tone={u.confirmed ? "bull" : "gold"}>
                          {u.confirmed ? "confirmed" : "unconfirmed"}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-muted">{u.provider ?? "email"}</td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-muted">
                        {fmtTime(u.created_at)}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-muted">
                        {u.last_sign_in_at ? fmtTime(u.last_sign_in_at) : "never"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === "alerts" && (
        <Card title="Price alerts (all users)">
          {alerts === null ? (
            <SkeletonRows rows={5} />
          ) : alerts.length === 0 ? (
            <EmptyState
              icon={<BellRing className="h-4 w-4" />}
              title="No alerts"
              description="Users' price alerts will show up here."
            />
          ) : (
            <div className="space-y-2">
              {alerts.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-panel-2 px-3 py-2 text-sm"
                >
                  <StatusDot tone={a.status === "triggered" ? "muted" : "bull"} />
                  <span className="font-medium">{a.symbol}</span>
                  <span className="text-xs text-muted">{a.market}</span>
                  <Badge tone={a.condition === "above" ? "bull" : "bear"}>
                    {a.condition} {a.price}
                  </Badge>
                  <Badge tone={a.status === "triggered" ? "muted" : "gold"}>{a.status}</Badge>
                  {a.status === "triggered" && (
                    <span className="font-mono text-xs text-muted">
                      fired @ {a.triggered_price} · {fmtTime(a.triggered_at)}
                    </span>
                  )}
                  <span className="ml-auto font-mono text-[10px] text-muted">
                    {a.user_id?.slice(0, 8)} · {fmtTime(a.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === "activity" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Platform activity">
            {activity === null ? (
              <SkeletonRows rows={5} />
            ) : activity.length === 0 ? (
              <EmptyState
                icon={<Activity className="h-4 w-4" />}
                title="No activity yet"
                description="Signals, alerts and feed events appear here."
              />
            ) : (
              <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
                {activity.map((row, i) => (
                  <div
                    key={String(row.id ?? i)}
                    className="rounded-lg border border-border bg-panel-2 px-3 py-2"
                  >
                    <div className="flex items-center gap-2 text-sm">
                      <Badge>{String(row.kind ?? "event")}</Badge>
                      <span className="truncate font-medium">{String(row.title ?? "")}</span>
                      <span className="ml-auto font-mono text-[10px] text-muted">
                        {fmtTime(String(row.created_at ?? ""))}
                      </span>
                    </div>
                    {row.body ? (
                      <p className="mt-1 truncate text-xs text-muted">{String(row.body)}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Notifications sent">
            {notifications === null ? (
              <SkeletonRows rows={5} />
            ) : notifications.length === 0 ? (
              <EmptyState
                icon={<BellRing className="h-4 w-4" />}
                title="No notifications"
                description="Alerts and broadcasts delivered to users appear here."
              />
            ) : (
              <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className="rounded-lg border border-border bg-panel-2 px-3 py-2"
                  >
                    <div className="flex items-center gap-2 text-sm">
                      <Badge>{n.kind}</Badge>
                      <span className="truncate font-medium">{n.title}</span>
                      <span className="ml-auto font-mono text-[10px] text-muted">
                        {fmtTime(n.created_at)}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-muted">
                      <span className="font-mono">{n.user_id.slice(0, 8)}</span>
                      {n.body && <span className="truncate">{n.body}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "broadcast" && (
        <Card title="Broadcast to all users">
          <p className="mb-3 text-sm text-muted">
            Sends an in-app notification to every registered user. They see it as a toast and a
            browser notification the next time they have QUONTRA open.
          </p>
          <div className="space-y-3">
            <label className="block">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                Title
              </div>
              <input
                value={bcTitle}
                onChange={(e) => setBcTitle(e.target.value)}
                maxLength={200}
                placeholder="New India index coverage is live"
                className={`${inputCls} w-full`}
              />
            </label>
            <label className="block">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
                Body
              </div>
              <textarea
                value={bcBody}
                onChange={(e) => setBcBody(e.target.value)}
                maxLength={1000}
                rows={4}
                placeholder="NIFTY IT, Pharma, Auto and 20 more instruments now have live quotes."
                className={`${inputCls} w-full resize-none`}
              />
            </label>
            <Button variant="gold" disabled={bcBusy} onClick={() => void handleBroadcast()}>
              <Megaphone className="h-3.5 w-3.5" />
              {bcBusy ? "Sending…" : "Send broadcast"}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-panel p-4">
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted">{label}</div>
      <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-text">{value}</div>
    </div>
  );
}
