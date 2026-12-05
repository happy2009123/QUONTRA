"use client";

import { useEffect, useState } from "react";
import { Bell, Send, Server, SlidersHorizontal } from "lucide-react";
import { useToast } from "@/components/Toast";
import { ServiceStatus } from "@/components/ServiceStatus";
import { Button, Card, Field, PageHeader, SkeletonRows, inputCls } from "@/components/ui";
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
  const toast = useToast();
  const [health, setHealth] = useState<Record<string, string | number> | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [notificationCount, setNotificationCount] = useState<number | null>(null);
  const [prefs, setPrefs] = useState<Prefs>({
    kind: "signal",
    enabled: true,
    min_confidence: 50,
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [channels, setChannels] = useState<NotificationChannels | null>(null);
  const [channelsLoading, setChannelsLoading] = useState(true);
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgToken, setTgToken] = useState("");
  const [tgChatId, setTgChatId] = useState("");
  const [whEnabled, setWhEnabled] = useState(false);
  const [whUrl, setWhUrl] = useState("");
  const [savingChannels, setSavingChannels] = useState(false);
  const [channelsError, setChannelsError] = useState<string | null>(null);
  const [channelsTesting, setChannelsTesting] = useState(false);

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
    setError(null);
    try {
      await saveNotificationSettings([prefs]);
      toast.success("Notification preferences saved");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to save";
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const touchChannels = () => {
    setChannelsError(null);
  };

  const handleSaveChannels = async () => {
    setChannelsError(null);
    if (tgEnabled && (!tgChatId.trim() || (!tgToken.trim() && !channels?.telegram.has_token))) {
      setChannelsError("Telegram needs a bot token and chat ID.");
      return;
    }
    if (whEnabled && !whUrl.trim()) {
      setChannelsError("Webhook needs a URL.");
      return;
    }
    setSavingChannels(true);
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
      toast.success("Alert channels saved");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to save channels";
      setChannelsError(msg);
      toast.error(msg);
    } finally {
      setSavingChannels(false);
    }
  };

  const handleTestChannels = async () => {
    setChannelsTesting(true);
    setChannelsError(null);
    try {
      const r = await testNotificationChannels();
      toast.success(`Test delivered via ${r.delivered.join(", ")}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Test failed";
      setChannelsError(msg);
      toast.error(msg);
    } finally {
      setChannelsTesting(false);
    }
  };

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        eyebrow="Account"
        title="Settings"
        description="Configure QUONTRA preferences and monitor notification settings."
      />

      {error && (
        <div className="rounded-lg border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
          {error}
        </div>
      )}

      <Card
        title="System status"
        description="Backend service health"
        actions={
          <Button size="sm" onClick={() => window.location.reload()}>
            <Server className="h-3.5 w-3.5" />
            Refresh
          </Button>
        }
      >
        {healthLoading ? (
          <SkeletonRows rows={4} />
        ) : health ? (
          <ServiceStatus services={health} />
        ) : (
          <p className="text-sm text-muted">
            Backend unreachable — start the API server to see status.
          </p>
        )}
      </Card>

      <Card
        title="Notification preferences"
        description={
          notificationCount !== null
            ? `You have ${notificationCount >= 5 ? "5+" : notificationCount} notification${
                notificationCount === 1 ? "" : "s"
              }.`
            : "Choose which events notify you and the minimum confidence required."
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSave();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Notification type">
              <select
                value={prefs.kind}
                onChange={(e) => setPrefs({ ...prefs, kind: e.target.value })}
                className={inputCls}
              >
                <option value="signal">Signal</option>
                <option value="position">Position</option>
                <option value="system">System</option>
              </select>
            </Field>

            <Field label="Min confidence (0–100)">
              <input
                type="number"
                min="0"
                max="100"
                value={prefs.min_confidence}
                onChange={(e) =>
                  setPrefs({
                    ...prefs,
                    min_confidence: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                  })
                }
                className={inputCls}
              />
            </Field>

            <label className="flex cursor-pointer items-end gap-2 pb-2 text-sm text-text">
              <input
                type="checkbox"
                checked={prefs.enabled}
                onChange={(e) => setPrefs({ ...prefs, enabled: e.target.checked })}
                className="h-4 w-4 accent-[#d4af37]"
              />
              Enabled
            </label>
          </div>

          <div className="flex items-center gap-3">
            <Button type="submit" variant="gold" disabled={saving}>
              <Bell className="h-4 w-4" />
              {saving ? "Saving…" : "Save preferences"}
            </Button>
          </div>
        </form>
      </Card>

      <Card
        title="Alert channels"
        description="Telegram DMs or any webhook (Discord, Slack, Zapier, IFTTT) — outside the app."
      >
        {channelsLoading ? (
          <SkeletonRows rows={3} />
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveChannels();
            }}
            className="space-y-3"
          >
            {channelsError && (
              <div className="rounded-lg border border-bear/40 bg-bear/10 px-3 py-2 text-sm text-bear">
                {channelsError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-border bg-panel-2 p-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
                  <input
                    type="checkbox"
                    checked={tgEnabled}
                    onChange={(e) => {
                      touchChannels();
                      setTgEnabled(e.target.checked);
                    }}
                    className="h-4 w-4 accent-[#d4af37]"
                  />
                  Enable Telegram
                </label>

                <div className="mt-3">
                  <Field label="Bot token">
                    <input
                      type="password"
                      value={tgToken}
                      placeholder="123456:ABC-… (from @BotFather)"
                      onChange={(e) => {
                        touchChannels();
                        setTgToken(e.target.value);
                      }}
                      className={inputCls}
                    />
                  </Field>
                </div>
                {channels?.telegram.has_token && !tgToken && (
                  <div className="mt-1 text-xs text-muted">Token saved — leave blank to keep it</div>
                )}

                <div className="mt-3">
                  <Field label="Chat ID">
                    <input
                      value={tgChatId}
                      placeholder="e.g. 123456789"
                      onChange={(e) => {
                        touchChannels();
                        setTgChatId(e.target.value);
                      }}
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="mt-1.5 text-[11px] leading-relaxed text-muted">
                  Message your bot once, then check
                  api.telegram.org/bot&lt;token&gt;/getUpdates for the chat id
                </div>
              </div>

              <div className="rounded-lg border border-border bg-panel-2 p-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-text">
                  <input
                    type="checkbox"
                    checked={whEnabled}
                    onChange={(e) => {
                      touchChannels();
                      setWhEnabled(e.target.checked);
                    }}
                    className="h-4 w-4 accent-[#d4af37]"
                  />
                  Enable webhook
                </label>

                <div className="mt-3">
                  <Field label="Webhook URL">
                    <input
                      value={whUrl}
                      placeholder="https://discord.com/api/webhooks/…"
                      onChange={(e) => {
                        touchChannels();
                        setWhUrl(e.target.value);
                      }}
                      className={inputCls}
                    />
                  </Field>
                </div>
                <div className="mt-1.5 text-[11px] text-muted">
                  POSTs JSON {"{source, kind, title, body}"}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="gold" disabled={savingChannels}>
                <SlidersHorizontal className="h-4 w-4" />
                {savingChannels ? "Saving…" : "Save channels"}
              </Button>
              <Button
                type="button"
                onClick={handleTestChannels}
                disabled={channelsTesting || (!tgEnabled && !whEnabled)}
              >
                <Send className="h-4 w-4" />
                {channelsTesting ? "Testing…" : "Send test alert"}
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
