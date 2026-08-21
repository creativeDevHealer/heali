"use client";

import { useEffect } from "react";

/**
 * Pings the visit endpoint once per browser per day — therapist note #81.
 *
 * The chart counts unique daily visitors, so one ping a day is all the data
 * there is to send; the localStorage stamp keeps route changes and reloads
 * from making the call again. The server enforces uniqueness anyway, so a
 * browser with storage disabled costs an extra request and nothing else.
 *
 * Fire-and-forget on purpose: nothing on the page waits for it, and a failure
 * is swallowed rather than surfaced.
 */

const STAMP_KEY = "heali:last-visit-ping";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function VisitTracker() {
  useEffect(() => {
    let alreadyPinged = false;
    try {
      alreadyPinged = window.localStorage.getItem(STAMP_KEY) === today();
    } catch {
      // Private mode or blocked storage — fall through and ping.
    }
    if (alreadyPinged) return;

    fetch("/api/analytics/visit", { method: "POST", keepalive: true })
      .then(() => {
        try {
          window.localStorage.setItem(STAMP_KEY, today());
        } catch {
          // Nothing to do; the server-side constraint still de-duplicates.
        }
      })
      .catch(() => {});
  }, []);

  return null;
}
