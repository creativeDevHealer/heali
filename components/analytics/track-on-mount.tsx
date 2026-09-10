"use client";

import { useEffect } from "react";
import { trackEvent } from "@/lib/analytics/events";

/**
 * Sends one Google Analytics event when a page mounts — for server-rendered
 * pages (a therapist profile) that have no client code of their own to call
 * trackEvent from.
 */
export function TrackOnMount({ event, params }: { event: string; params?: Record<string, unknown> }) {
  // Serialised so a new-but-equal params object on re-render doesn't resend.
  const serialised = JSON.stringify(params ?? {});
  useEffect(() => {
    trackEvent(event, JSON.parse(serialised) as Record<string, unknown>);
  }, [event, serialised]);
  return null;
}
