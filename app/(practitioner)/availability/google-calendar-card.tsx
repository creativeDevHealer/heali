"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { CalendarSync, Link2Off, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  disconnectCalendar,
  fetchCalendarConnection,
  requestCalendarSync,
} from "./calendar-actions";

/**
 * "Sync to my calendar" — therapist note #35.
 *
 * Connecting is a full-page redirect through Google's consent screen, so the
 * button is a plain link to the route that starts it rather than a fetch. The
 * callback comes back to /availability?calendar=<reason>, which is what the
 * toast below reports on.
 */

const TOASTS: Record<string, { key: string; kind: "success" | "error" | "info" }> = {
  connected: { key: "googleToastConnected", kind: "success" },
  cancelled: { key: "googleToastCancelled", kind: "info" },
  denied: { key: "googleToastDenied", kind: "error" },
  blocked: { key: "googleToastBlocked", kind: "error" },
  failed: { key: "googleToastFailed", kind: "error" },
  unavailable: { key: "googleUnavailable", kind: "error" },
};

export function GoogleCalendarCard() {
  const t = useTranslations("practitioner.calendar");
  const locale = useLocale();
  const intlLocale = locale === "he" ? "he-IL" : "en-GB";
  const [isWorking, setIsWorking] = useState(false);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ["calendar-connection"],
    queryFn: fetchCalendarConnection,
  });

  // The OAuth round trip lands back here with its outcome in the URL. Read
  // straight off `window` rather than through useSearchParams: this only ever
  // runs in the browser, and it keeps the page from needing a Suspense
  // boundary it does not otherwise want.
  useEffect(() => {
    const outcome = new URLSearchParams(window.location.search).get("calendar");
    if (!outcome) return;
    const entry = TOASTS[outcome];
    if (!entry) return;
    toast[entry.kind](t(entry.key));
    // Drop the parameter so a refresh does not replay the toast.
    window.history.replaceState({}, "", window.location.pathname);
  }, [t]);

  const handleSync = async () => {
    setIsWorking(true);
    const result = await requestCalendarSync();
    if (result.success) toast.success(t("googleSyncQueued"));
    else toast.error(result.error);
    setIsWorking(false);
    void refetch();
  };

  const handleDisconnect = async () => {
    if (!window.confirm(t("googleDisconnectConfirm"))) return;
    setIsWorking(true);
    const result = await disconnectCalendar();
    if (result.success) toast.success(t("googleDisconnected"));
    else toast.error(result.error);
    setIsWorking(false);
    void refetch();
  };

  return (
    <div className="rounded-[16px] border border-border bg-white p-4">
      <div className="mb-1.5 flex items-center gap-2">
        <CalendarSync className="size-5 text-primary" />
        <h2 className="text-[16px] font-semibold text-black">{t("googleSyncTitle")}</h2>
      </div>
      <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">
        {t("googleSyncDescription")}
      </p>

      {isLoading ? (
        <Spinner size="sm" />
      ) : !data?.available ? (
        // The OAuth client is not configured yet. Say so plainly instead of
        // offering a button that dead-ends at Google.
        <p className="text-[14px] text-muted-foreground">{t("googleUnavailable")}</p>
      ) : !data.connected ? (
        <Button asChild className="h-[44px] bg-accent text-black">
          <a href="/api/google-calendar/connect">{t("googleConnect")}</a>
        </Button>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-[15px] text-black">
              {data.accountEmail
                ? t("googleConnectedAs", { email: data.accountEmail })
                : t("googleConnectedNoEmail")}
            </span>
            <span className="text-[13px] text-muted-foreground">
              {data.lastSyncedAt
                ? t("googleLastSynced", {
                    when: new Date(data.lastSyncedAt).toLocaleString(intlLocale),
                  })
                : t("googleNeverSynced")}
            </span>
            <span className="text-[13px] text-muted-foreground">
              {t("googleBusyCount", { count: data.busyWindowCount })}
            </span>
          </div>

          {/* A revoked grant must be visible: without this the calendar would
              simply stop blocking hours and look like it was working. */}
          {data.lastError && (
            <div className="flex items-start gap-2 rounded-[10px] bg-[#ffe0e2] px-3 py-2 text-[13px] text-destructive">
              <TriangleAlert className="mt-[2px] size-4 shrink-0" />
              <span>
                {data.lastError === "reauth_required"
                  ? t("googleReauthNeeded")
                  : t("googleSyncFailedNotice")}
              </span>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {data.lastError === "reauth_required" ? (
              <Button asChild className="h-[44px] bg-accent text-black">
                <a href="/api/google-calendar/connect">{t("googleReconnect")}</a>
              </Button>
            ) : (
              <Button
                onClick={handleSync}
                disabled={isWorking}
                className="h-[44px] bg-accent text-black"
              >
                {isWorking ? <Spinner size="sm" /> : <RefreshCw className="size-4 me-1" />}
                {t("googleSyncNow")}
              </Button>
            )}
            <Button
              onClick={handleDisconnect}
              disabled={isWorking}
              variant="secondary"
              className="h-[44px] bg-[#f4f7f7]"
            >
              <Link2Off className="size-4 me-1" />
              {t("googleDisconnect")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
