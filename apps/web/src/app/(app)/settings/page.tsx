"use client";

import { useEffect, useState } from "react";
import {
  fetchHealth,
  fetchNotifications,
  saveNotificationSettings,
} from "@/lib/api";

type Prefs = {
  kind: string;
  enabled: boolean;
  min_confidence: number;
};

export default function SettingsPage() {
  const [health, setHealth] = useState<Record<string, string | number> | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [notificationCount, setNotificationCount] = useState<number | null>(null);
  const [prefs, setPrefs] = useState<Prefs>({
    kind: "signal",
    enabled: true,
    min_confidence: 50,
  });
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchHealth()
      .then((h) => setHealth(h.services))
      .catch(() => setHealth(null))
      .finally(() => setHealthLoading(false));
    fetchNotifications(5)
      .then((n) => setNotificationCount(n.count))
      .catch(() => setNotificationCount(null));
  }, []);

  const handleSave = async () => {
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      await saveNotificationSettings([prefs]);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div>
        <h1 className="text-lg font-semibold">Settings</h1>
        <p className="text-xs text-muted">
          Configure QUONTRA preferences and monitor notification settings.
        </p>
      </div>

      {error && (
        <div className="rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
          {error}
        </div>
      )}

      <div className="rounded-lg border border-border bg-panel p-4">
        <h2 className="text-sm font-medium text-gold">System status</h2>
        {healthLoading ? (
          <div className="mt-3 text-sm text-muted">Loading status…</div>
        ) : health ? (
          <div className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
            {Object.entries(health).map(([k, v]) => {
              const sv = String(v);
              const ok = /ok|ready|live|rest-only/i.test(sv);
              const bad = /error|not configured|unavailable/i.test(sv);
              return (
                <div
                  key={k}
                  className="flex items-center justify-between rounded border border-border bg-panel-2 px-3 py-2"
                >
                  <span className="uppercase tracking-wider text-muted">
                    {k.replace(/_/g, " ")}
                  </span>
                  <span
                    className={
                      bad ? "text-bear" : ok ? "text-bull" : "text-gold"
                    }
                  >
                    {sv}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="mt-3 text-sm text-muted">
            Backend unreachable — start the API server to see status.
          </div>
        )}
      </div>

      <div className="rounded-lg border border-border bg-panel p-4">
        <h2 className="text-sm font-medium text-gold">Notification preferences</h2>
        <p className="mt-1 text-xs text-muted">
          Choose which events notify you and the minimum confidence required.
          {notificationCount !== null &&
            ` You have ${notificationCount >= 5 ? "5+" : notificationCount} notification${
              notificationCount === 1 ? "" : "s"
            }.`}
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSave();
          }}
          className="mt-3 space-y-3"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block text-[10px] uppercase tracking-wider text-muted">
              Notification type
              <select
                value={prefs.kind}
                onChange={(e) => {
                  setSaved(false);
                  setPrefs({ ...prefs, kind: e.target.value });
                }}
                className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
              >
                <option value="signal">Signal</option>
                <option value="position">Position</option>
                <option value="system">System</option>
              </select>
            </label>

            <label className="block text-[10px] uppercase tracking-wider text-muted">
              Min confidence (0–100)
              <input
                type="number"
                min="0"
                max="100"
                value={prefs.min_confidence}
                onChange={(e) => {
                  setSaved(false);
                  setPrefs({
                    ...prefs,
                    min_confidence: Math.max(
                      0,
                      Math.min(100, Number(e.target.value) || 0)
                    ),
                  });
                }}
                className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
              />
            </label>

            <label className="flex flex-col justify-end pb-1 text-[10px] uppercase tracking-wider text-muted">
              <span className="flex items-center gap-2 normal-case">
                <input
                  type="checkbox"
                  checked={prefs.enabled}
                  onChange={(e) => {
                    setSaved(false);
                    setPrefs({ ...prefs, enabled: e.target.checked });
                  }}
                  className="h-4 w-4 accent-[#d4af37]"
                />
                Enabled
              </span>
            </label>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="rounded bg-gold px-4 py-2 text-sm font-medium text-black hover:opacity-90 disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save preferences"}
            </button>
            {saved && <span className="text-sm text-bull">Saved</span>}
          </div>
        </form>
      </div>
    </div>
  );
}
