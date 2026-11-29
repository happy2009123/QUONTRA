"use client";

import { useEffect, useState } from "react";
import { fetchHealth, fetchNotifications, saveNotificationSettings } from "@/lib/api";
import { useSupacheck } from "@/lib/supabase-browser";
import { fmtPrice, fmtPct } from "@/lib/format";
import { PaperTradingEngine } from "@/api/quontra_api/paper";

export default function SettingsPage() {
  const [health, setHealth] = useState(null);
  const [notifications, setNotifications] = useState({});
  const [prefs, setPrefs] = useState({
    kind: "",
    enabled: false,
    min_confidence: 50,
  });
  const [profile, setProfile] = useState({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const engine = new PaperTradingEngine({}, []);

  useEffect(() => {
    fetchHealth().then((h) => setHealth(h?.services));
    fetchNotifications().then((n) => setNotifications(n));
    // fetch profile – simplified: just read profiles table user row
    // In real use Supabase client gets user auth state
    setProfile({ id: "current-user", display_name: "Trader" });
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveNotificationSettings([prefs]);
      setSaving(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
      setSaving(false);
    }
  };

  return (
    <div className="p-4 space-y-4">
      <div>
        <h1 className="text-lg font-semibold">Settings</h1>
        <p className="text-xs text-muted">
          Configure QUONTRA preferences and monitor notification settings.
        </p>
      </div>

      {health && (
        <div className="rounded-lg border border-border bg-panel p-4">
          <h2 className="text-sm font-medium text-gold mb-3">System status</h2>
          <div className="grid grid-cols-2 gap-2 text-xs">
            {Object.entries(health).map(([k, v]) => (
              <div key={k} className="flex items-start gap-2">
                <span className="text-muted text-[10px] uppercase tracking-wider">{k.replace(/_/g, " ")}</span>
                <span className={/error|not configured/i.test(k) ? "text-bear" : /ok/.test(k) ? "text-bull" : "text-muted"}>
                  {v}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <h2 className="text-sm font-medium text-gold mb-3">Notification preferences</h2>
        <p className="text-[10px] uppercase tracking-wider text-muted mb-2">
          Enable/disable signal / position / system notifications and set confidence thresholds.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSave();
          }}
        >
          <div className="grid grid-cols-2 gap-3 mb-3">
            <label className="block text-[10px] uppercase tracking-wider text-muted">
              <input
                type="checkbox"
                checked={prefs.enabled}
                onChange={(e) => setPrefs({ ...prefs, enabled: e.target.checked })}
                className="rounded border border-border bg-panel-2 px-2 py-1"
              />
              Signal notifications
            </label>
            <label className="block text-[10px] uppercase tracking-wider text-muted">
              <input
                type="checkbox"
                checked={prefs.enabled}
                onChange={(e) => setPrefs({ ...prefs, enabled: e.target.checked })}
                className="rounded border border-border bg-panel-2 px-2 py-1"
              />
              Position notifications
            </label>
          </div>
          <div className="mb-3">
            <label className="block text-[10px] uppercase tracking-wider text-muted">
              Min confidence (0–100)
            </label>
            <input
              type="number"
              min="0"
              max="100"
              value={prefs.min_confidence}
              onChange={(e) =>
                setPrefs({ ...prefs, min_confidence: Number(e.target.value) })
              }
              className="w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm outline-none focus:border-gold"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="rounded bg-gold px-4 py-2 text-sm font-medium text-black hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save preferences"}
          </button>
          {error && <p className="mt-2 text-sm text-bear">{error}</p>}
        </form>
      </div>

      {error && <p className="text-sm text-bear mt-2">{error}</p>}
    </div>
  );
}