"use client";

import { useEffect } from "react";
import { trackEvent } from "@/lib/analytics/events";

/**
 * Sends one Google Analytics event when a page mounts — for server-rendered
 * pages (a therapist profile) that have no client code of their own to call
 * trackEvent from.
 *
 * `onceKey` makes it a conversion rather than a view: a page that confirms a
 * payment would otherwise count it again on every reload, so the key is
 * remembered for the browser session and the event fires only the first time.
 */
export function TrackOnMount({
  event,
  params,
  onceKey,
}: {
  event: string;
  params?: Record<string, unknown>;
  onceKey?: string;
}) {
  // Serialised so a new-but-equal params object on re-render doesn't resend.
  const serialised = JSON.stringify(params ?? {});
  useEffect(() => {
    if (onceKey) {
      const storageKey = `heali:tracked:${onceKey}`;
      try {
        if (window.sessionStorage.getItem(storageKey)) return;
        window.sessionStorage.setItem(storageKey, "1");
      } catch {
        // Storage blocked: sending twice is better than not at all.
      }
    }
    trackEvent(event, JSON.parse(serialised) as Record<string, unknown>);
  }, [event, serialised, onceKey]);
  return null;
}
