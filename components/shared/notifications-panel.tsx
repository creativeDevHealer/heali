"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { X, Bell } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import type { NotificationAudience } from "./notifications-bell";

interface Notification {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  readAt: string | null;
  createdAt: string;
}

interface NotificationsPanelProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  role: NotificationAudience;
}

export function NotificationsPanel({ open, onClose, userId, role }: NotificationsPanelProps) {
  const t = useTranslations("notifications");
  const locale = useLocale();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Captured when the list loads rather than read during render: Date.now() in
  // render is impure, and pinning one instant also stops two rows an hour apart
  // being measured against different "now"s.
  const [loadedAt, setLoadedAt] = useState(() => Date.now());

  function timeAgo(dateStr: string): string {
    const diff = loadedAt - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return t("timeAgoMinutes", { count: mins });
    const hours = Math.floor(mins / 60);
    if (hours < 24) return t("timeAgoHours", { count: hours });
    const days = Math.floor(hours / 24);
    return t("timeAgoDays", { count: days });
  }

  function getNotificationText(n: Notification): { title: string; description: string; href?: string } {
    const payload = n.payload ?? {};
    switch (n.type) {
      case "new_practitioner":
        return {
          title: t("newPractitionerTitle"),
          description: t("newPractitionerDescription", {
            name: String(payload.practitionerName ?? t("defaultPractitionerName")),
          }),
          href: "/admin/practitioners",
        };
      case "new_review":
        return {
          title: t("newReviewTitle"),
          description: t("newReviewDescription", {
            rating: String(payload.rating ?? ""),
            name: String(payload.reviewerName ?? t("defaultReviewerName")),
          }),
        };
      case "booking_confirmed":
        return {
          title: t("bookingConfirmedTitle"),
          description: t("bookingConfirmedDescription"),
          href: "/my-treatments",
        };
      case "booking_canceled_by_admin":
        return {
          title: t("canceledByAdminTitle"),
          description: payload.reason
            ? t("canceledByAdminWithReason", { reason: String(payload.reason) })
            : t("canceledByAdminDescription"),
          // Both sides get this row, and a practitioner is barred from
          // /my-treatments — sending them there lands them on the homepage.
          href: role === "practitioner" ? "/dashboard" : "/my-treatments",
        };
      case "booking_declined":
        return {
          title: t("bookingDeclinedTitle"),
          description: t("bookingDeclinedDescription"),
          href: "/my-treatments",
        };
      case "new_booking":
        return {
          title: t("newBookingTitle"),
          description: t("newBookingDescription", {
            name: String(payload.patientName ?? t("defaultPatientName")),
          }),
          href: "/dashboard",
        };
      case "new_specialty_pending":
        return {
          title: t("newSpecialtyPendingTitle"),
          description: t("newSpecialtyPendingDescription", {
            name: String(payload.practitionerName ?? t("defaultPractitionerName")),
            specialty: String(payload.specialtyName ?? ""),
          }),
          href: "/admin/specialties",
        };
      // T71 billing notices. The monthly job has no request to read a language
      // from, so it writes the sentence already in the therapist's own language
      // and we render it as stored. `period` is the shape the admin-triggered
      // reminder writes instead — both reach this case.
      case "invoice_window_open":
      case "invoice_final_reminder":
      case "invoice_reminder":
        return {
          title: t("invoiceReminderTitle"),
          description: payload.message
            ? String(payload.message)
            : t("invoiceReminderDescription", { period: String(payload.period ?? "") }),
          href: "/income",
        };
      case "invoice_approved":
        return {
          title: t("invoiceApprovedTitle"),
          description: t("invoiceApprovedDescription", {
            period: String(payload.period ?? ""),
            amount: String(payload.amount ?? ""),
          }),
          href: "/income",
        };
      case "invoice_submitted": {
        // Every admin reads the same row, so it stores the ISO start rather than a
        // label and each of them sees the month in their own language.
        const period = payload.periodStart
          ? new Date(String(payload.periodStart)).toLocaleDateString(
              locale === "he" ? "he-IL" : "en-GB",
              { month: "long", year: "numeric" }
            )
          : String(payload.period ?? "");
        return {
          title: t("invoiceSubmittedTitle"),
          description: t("invoiceSubmittedDescription", {
            name: String(payload.name ?? t("defaultPractitionerName")),
            period,
          }),
          href: "/admin/invoices",
        };
      }
      case "booking_approved":
        return {
          title: t("bookingApprovedTitle"),
          description: t("bookingApprovedDescription", {
            name: String(payload.practitionerName ?? t("defaultPractitionerName")),
          }),
          href: "/my-treatments",
        };
      // Bookings are never approved automatically (client, 2026-09-11), so the
      // therapist is reminded while one waits — and the team is told.
      case "booking_approval_reminder":
        return {
          title: t("approvalReminderTitle"),
          description: t("approvalReminderDescription", {
            name: String(payload.patientName || t("defaultPatientName")),
            date: String(payload.scheduledDate ?? ""),
            time: String(payload.scheduledTime ?? ""),
          }),
          href: "/dashboard",
        };
      case "booking_approval_overdue":
        return {
          title: t("approvalOverdueTitle"),
          description: t("approvalOverdueDescription", {
            practitioner: String(payload.practitionerName || t("defaultPractitionerName")),
            patient: String(payload.patientName || t("defaultPatientName")),
            date: String(payload.scheduledDate ?? ""),
            time: String(payload.scheduledTime ?? ""),
          }),
          href: "/admin/treatments",
        };
      case "practitioner_approval_stale":
        return {
          title: t("approvalStaleTitle"),
          description: t("approvalStaleDescription", {
            name: String(payload.practitionerName ?? t("defaultPractitionerName")),
          }),
          href: "/admin/practitioners",
        };
      case "profile_not_published_missing_photo":
        return {
          title: t("missingPhotoTitle"),
          description: t("missingPhotoDescription"),
          href: String(payload.actionUrl ?? "/profile"),
        };
      // T54 — the moment admin grants the badge.
      case "recommended_badge_granted":
        return {
          title: t("recommendedBadgeTitle"),
          description: t("recommendedBadgeDescription"),
          href: String(payload.actionUrl ?? "/profile"),
        };
      case "treatment_type_approved":
        return {
          title: t("treatmentTypeApprovedTitle"),
          description: t("treatmentTypeApprovedDescription"),
          href: "/profile",
        };
      case "treatment_type_rejected":
        return {
          title: t("treatmentTypeRejectedTitle"),
          description: payload.reason
            ? t("treatmentTypeRejectedWithReason", { reason: String(payload.reason) })
            : t("treatmentTypeRejectedDescription"),
          href: "/profile",
        };
      case "new_organization":
        return {
          title: t("newOrganizationTitle"),
          description: t("newOrganizationDescription", {
            name: String(payload.legalName ?? ""),
            count: String(payload.employeeCount ?? ""),
          }),
          href: "/admin/organizations",
        };
      default:
        // A type nobody has written a case for yet. Showing the raw identifier
        // would put "invoice_reminder" in front of a therapist, so fall back to
        // the generic title alone.
        return { title: t("defaultTitle"), description: "" };
    }
  }

  useEffect(() => {
    if (!open || !userId) return;

    async function load() {
      const supabase = createClient();
      const { data } = await supabase
        .from("notifications")
        .select("id, type, payload, read_at, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(20);

      setNotifications((data ?? []).map((n) => ({
        id: n.id,
        type: n.type,
        payload: (n.payload as Record<string, unknown>) ?? {},
        readAt: n.read_at,
        createdAt: n.created_at,
      })));
      setLoadedAt(Date.now());
      setIsLoading(false);

      // Mark all as read
      if (data && data.length > 0) {
        const unreadIds = data.filter((n) => !n.read_at).map((n) => n.id);
        if (unreadIds.length > 0) {
          await supabase
            .from("notifications")
            .update({ read_at: new Date().toISOString() })
            .in("id", unreadIds);
        }
      }
    }
    load();
  }, [open, userId]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="absolute inset-y-0 right-0 w-full max-w-[400px] bg-white shadow-xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <div className="flex items-center gap-2">
            <Bell className="size-5 text-black" />
            <h2 className="text-[20px] font-bold text-black">{t("title")}</h2>
          </div>
          <button onClick={onClose}>
            <X className="size-5 text-muted-foreground" />
          </button>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto">
          {isLoading ? (
            <p className="text-center text-muted-foreground py-10">{t("loading")}</p>
          ) : notifications.length === 0 ? (
            <p className="text-center text-muted-foreground py-10">{t("empty")}</p>
          ) : (
            notifications.map((n) => {
              const { title, description, href } = getNotificationText(n);
              const isRead = !!n.readAt;
              const rowClass = `block px-5 py-4 border-b border-border transition-colors ${
                isRead ? "opacity-50" : ""
              } ${href ? "hover:bg-[#f4f7f7] cursor-pointer" : ""}`;
              const body = (
                <>
                  <p className="text-[16px] font-semibold text-black">{title}</p>
                  <p className="text-[14px] text-[#666] mt-0.5">{description}</p>
                  <p className="text-[12px] text-[#b8b8b8] mt-1">{timeAgo(n.createdAt)}</p>
                </>
              );
              return href ? (
                <Link key={n.id} href={href} onClick={onClose} className={rowClass}>
                  {body}
                </Link>
              ) : (
                <div key={n.id} className={rowClass}>
                  {body}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
