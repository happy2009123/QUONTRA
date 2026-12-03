"use client";

import { useEffect, useState } from "react";
import {
  fetchHealth,
  fetchNotifications,
  fetchNotificationChannels,
  saveNotificationChannels,
  saveNotificationSettings,
  testNotificationChannels,
  type NotificationChannels,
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

  const [channels, setChannels] = useState<NotificationChannels | null>(null);
  const [channelsLoading, setChannelsLoading] = useState(true);
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgToken, setTgToken] = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [whEnabled, setWhEnabled] = useState(false);
  const [whUrl, setWhUrl] = useState("");
  const [channelsSaved, setChannelsSaved] = useState(false);
  const [channelsTesting, setChannelsTesting] = useState(false);
  const [channelsError, setChannelsError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);

  useEffect(() => {
    fetchHealth()
      .then((h) => setHealth(h.services))
      .catch(() => setHealth(null))
      .finally(() => setHealthLoading(false));
    fetchNotifications(5)
      .then((n) => setNotificationCount(n.count))
      .catch(() => setNotificationCount(null));
    fetchNotificationChannels()
      .then((c) => {
        setChannels(c);
        setTgEnabled(c.telegram.enabled);
        setTgChatId(c.telegram.chat_id);
        setWhEnabled(c.webhook.enabled);
        setWhUrl(c.webhook.url);
      })
      .catch(() => setChannels(null))
      .finally(() => setChannelsLoading(false));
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

  const touchChannels = () => {
    setSaved(false);
    setChannelsSaved(false);
    setChannelsError(null);
  };

  const handleSaveChannels = async () => {
    setChannelsSaved(false);
    setChannelsError(null);
    if (tgEnabled && (!tgChatId.trim() || (!tgToken.trim() && !channels?.telegram.has_token))) {
      setChannelsError("Telegram needs a bot token and chat ID.");
      return;
    }
    if (whEnabled && !whUrl.trim()) {
      setChannelsError("Webhook needs a URL.");
      return;
    }
    setSaving(true);
    try {
      const updated = await saveNotificationChannels({
        telegram_enabled: tgEnabled,
        telegram_bot_token: tgToken.trim() || undefined,
        telegram_chat_id: tgChatId.trim(),
        webhook_enabled: whEnabled,
        webhook_url: whUrl.trim(),
      });
      setChannels(updated);
      setTgToken("");
      setChannelsSaved(true);
    } catch (e) {
      setChannelsError(e instanceof Error ? e.message : "Failed to save channels");
    } finally {
      setSaving(false);
    }
  };

  const handleTestChannels = async () => {
    setChannelsTesting(true);
    setChannelsError(null);
    setTestResult(null);
    try {
      const r = await testNotificationChannels();
      setTestResult(`Delivered via ${r.delivered.join(", ")}`);
    } catch (e) {
      setChannelsError(e instanceof Error ? e.message : "Test failed");
    } finally {
      setChannelsTesting(false);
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

      <div className="rounded-lg border border-border bg-panel p-4">
        <h2 className="text-sm font-medium text-gold">Alert channels</h2>
        <p className="mt-1 text-xs text-muted">
          Get signal alerts outside the app — Telegram DMs or any webhook
          (Discord, Slack, Zapier, IFTTT).
        </p>

        {channelsLoading ? (
          <div className="mt-3 text-sm text-muted">Loading channels…</div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveChannels();
            }}
            className="mt-3 space-y-3"
          >
            {channelsError && (
              <div className="rounded border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
                {channelsError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded border border-border bg-panel-2 p-3">
                <label className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted">
                  <input
                    type="checkbox"
                    checked={tgEnabled}
                    onChange={(e) => {
                      touchChannels();
                      setTgEnabled(e.target.checked);
                    }}
                    className="h-4 w-4 accent-[#d4af37]"
                  />
                  <span className="normal-case">Enable Telegram</span>
                </label>

                <label className="mt-3 block text-[10px] uppercase tracking-wider text-muted">
                  Bot token
                  <input
                    type="password"
                    value={tgToken}
                    placeholder="123456:ABC-… (from @BotFather)"
                    onChange={(e) => {
                      touchChannels();
                      setTgToken(e.target.value);
                    }}
                    className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
                  />
                </label>
                {channels?.telegram.has_token && !tgToken && (
                  <div className="mt-1 text-xs text-muted">
                    Token saved — leave blank to keep it
                  </div>
                )}

                <label className="mt-3 block text-[10px] uppercase tracking-wider text-muted">
                  Chat ID
                  <input
                    value={tgChatId}
                    placeholder="e.g. 123456789"
                    onChange={(e) => {
                      touchChannels();
                      setTgChatId(e.target.value);
                    }}
                    className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
                  />
                </label>
                <div className="mt-1 text-xs text-muted">
                  Message your bot once, then check
                  api.telegram.org/bot&lt;token&gt;/getUpdates for the chat id
                </div>
              </div>

              <div className="rounded border border-border bg-panel-2 p-3">
                <label className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted">
                  <input
                    type="checkbox"
                    checked={whEnabled}
                    onChange={(e) => {
                      touchChannels();
                      setWhEnabled(e.target.checked);
                    }}
                    className="h-4 w-4 accent-[#d4af37]"
                  />
                  <span className="normal-case">Enable webhook</span>
                </label>

                <label className="mt-3 block text-[10px] uppercase tracking-wider text-muted">
                  Webhook URL
                  <input
                    value={whUrl}
                    placeholder="https://discord.com/api/webhooks/…"
                    onChange={(e) => {
                      touchChannels();
                      setWhUrl(e.target.value);
                    }}
                    className="mt-1 w-full rounded border border-border bg-panel-2 px-2.5 py-1.5 text-sm normal-case text-text outline-none focus:border-gold"
                  />
                </label>
                <div className="mt-1 text-xs text-muted">
                  POSTs JSON {"{source, kind, title, body}"}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={saving}
                className="rounded bg-gold px-4 py-2 text-sm font-medium text-black hover:opacity-90 disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save channels"}
              </button>
              <button
                type="button"
                onClick={handleTestChannels}
                disabled={channelsTesting || (!tgEnabled && !whEnabled)}
                className="rounded bg-gold px-4 py-2 text-sm font-medium text-black hover:opacity-90 disabled:opacity-50"
              >
                {channelsTesting ? "Testing…" : "Send test alert"}
              </button>
              {channelsSaved && (
                <span className="text-sm text-bull">Saved</span>
              )}
              {testResult && (
                <span className="text-sm text-bull">{testResult}</span>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
