"use client";

import { useEffect, useRef } from "react";
import { useToast } from "@/components/Toast";
import { fetchNotifications } from "@/lib/api";

const STORAGE_KEY = "quontra_last_notification_ms";
const POLL_MS = 20_000;

/**
 * Global notification poller: watches /api/notifications for events newer
 * than the last seen timestamp and surfaces them as an in-app toast plus a
 * browser Notification (permission requested lazily on first event).
 * Mounted once in the authenticated app layout.
 */
export function NotificationBridge() {
  const toast = useToast();
  const toastRef = useRef(toast);

  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;

    const lastSeen = (): number => {
      const stored = Number(localStorage.getItem(STORAGE_KEY) || 0);
      return Number.isFinite(stored) && stored > 0
        ? stored
        : Date.now();
    };

    const notifyBrowser = (title: string, body: string) => {
      try {
        if (!("Notification" in window)) return;
        if (Notification.permission === "default") {
          void Notification.requestPermission().then(() => {
            if (Notification.permission === "granted") {
              new Notification(title, { body });
            }
          });
          return;
        }
        if (Notification.permission === "granted") {
          new Notification(title, { body });
        }
      } catch {
        /* blocked or unsupported — in-app toast already shown */
      }
    };

    const poll = async () => {
      if (cancelled) return;
      try {
        const since = lastSeen();
        const r = await fetchNotifications(50, since);
        if (cancelled) return;
        const events = [...(r.notifications ?? [])].reverse(); // oldest first
        if (events.length > 0) {
          let maxTs = since;
          for (const ev of events) {
            const ts = Date.parse(ev.created_at);
            if (Number.isFinite(ts)) maxTs = Math.max(maxTs, ts);
            toastRef.current.info(ev.title);
            notifyBrowser("QUONTRA", ev.title);
          }
          localStorage.setItem(STORAGE_KEY, String(maxTs));
        }
      } catch {
        /* backend unreachable — keep last seen, retry next tick */
      } finally {
        if (!cancelled) timer = window.setTimeout(poll, POLL_MS);
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  return null;
}
