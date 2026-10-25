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

/** A booking outcome report's kind, as stored — anything else reads as "attended". */
function outcomeKind(value: unknown): "attended" | "no_show" | "late_cancel" {
  return value === "no_show" || value === "late_cancel" ? value : "attended";
}

export function NotificationsPanel({ open, onClose, userId, role }: NotificationsPanelProps) {
  const t = useTranslations("notifications");
  const tPlus = useTranslations("adminPlus");
  const locale = useLocale();
  // Booking lifecycle notices — Terms §5, §6, §10 / Agreement §4, §7, §8.
  const tLife = useTranslations("bookingLifecycle.notifications");
  // Package sharing and cancellation — Terms §8.5, §8.6, §9.
  const tPkg = useTranslations("packagesPlus");
  // Attendance confirmed by QR scan — PRD §9.3.
  const tBooking = useTranslations("bookingPlus.notifications");
  // Therapist account notices — PRD §7.2, §7.3, note #53.
  const tPrac = useTranslations("practitionerPlus.notifications");
  // Packages-track approvals and invites that name packages (client notes 2026-10-25).
  const tTrack = useTranslations("packageTrack");
  const tCommon = useTranslations("common");
  // Therapist receipts and direct profile edits (client notes 2026-10-25).
  const tReceiptNotif = useTranslations("practitionerReceipts.notifications");
  const tProfileEdit = useTranslations("profileEdit");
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
      // PRD §9.3 — the patient scanned the therapist's QR code.
      case "attendance_confirmed":
        return {
          title: tBooking("attendanceConfirmedTitle"),
          description: tBooking("attendanceConfirmedDescription", {
            name: String(payload.patientName || t("defaultPatientName")),
            date: String(payload.scheduledDate ?? ""),
            time: String(payload.scheduledTime ?? ""),
          }),
          href: "/dashboard",
        };
      case "new_specialty_pending":
        return {
          title: t("newSpecialtyPendingTitle"),
          // The onboarding action writes `{ specialtyId, name }` — `name` is the
          // specialty. `specialtyName` is read first for any row written with
          // the fuller shape; both kinds render. (The comment lives here rather
          // than inside the call: the i18n checker reads the argument object
          // literally and a comment between its keys makes it miss one.)
          description: t("newSpecialtyPendingDescription", {
            name: String(payload.practitionerName || t("defaultPractitionerName")),
            specialty: String(payload.specialtyName || payload.name || ""),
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
      // Client notes 2026-10-25 — a therapist's own monthly receipt: uploaded
      // (to every admin), then approved / rejected / paid (to the therapist).
      // Rows store the ISO month start; each reader sees it in their language.
      case "receipt_submitted":
      case "receipt_reviewed": {
        const period = payload.periodStart
          ? (() => {
              const [y, m] = String(payload.periodStart).split("-").map(Number);
              return new Date(y, (m || 1) - 1, 1).toLocaleDateString(
                locale === "he" ? "he-IL" : "en-GB",
                { month: "long", year: "numeric" }
              );
            })()
          : "";
        if (n.type === "receipt_submitted") {
          return {
            title: tReceiptNotif("submittedTitle"),
            description: tReceiptNotif("submittedDescription", {
              name: String(payload.name || t("defaultPractitionerName")),
              period,
            }),
            href: "/admin/invoices",
          };
        }
        const decision =
          payload.decision === "rejected" || payload.decision === "paid" ? payload.decision : "approved";
        const payDate = payload.expectedPayDate
          ? String(payload.expectedPayDate).split("-").reverse().join("/")
          : "";
        return {
          title: tReceiptNotif(`${decision}Title`),
          description: tReceiptNotif(`${decision}Description`, {
            period,
            date: payDate,
            reason: String(payload.reason ?? ""),
          }),
          href: "/income#receipts",
        };
      }
      // Client notes 2026-10-25 — an approved therapist edited their profile
      // directly; admin reviews it and can revert from the edit panel (#80).
      case "practitioner_profile_updated": {
        const fields = Array.isArray(payload.fields)
          ? payload.fields
              .filter((f): f is string => typeof f === "string")
              .map((f) =>
                ["phone", "clinics", "languages", "bio", "certification"].includes(f)
                  ? tProfileEdit(`fieldNames.${f}`)
                  : f
              )
              .join(", ")
          : "";
        return {
          title: tProfileEdit("adminNotifTitle"),
          description: tProfileEdit("adminNotifDescription", {
            name: String(payload.practitionerName || t("defaultPractitionerName")),
            fields,
          }),
          href: payload.practitionerId
            ? `/admin/practitioners/${String(payload.practitionerId)}`
            : "/admin/practitioners",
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
      // Terms §5.2 — a request unanswered for 24 hours lapsed. One row per
      // reader, each worded for them.
      case "booking_expired":
        return {
          title: tLife("expiredTitle"),
          description: tLife("expiredDescription", {
            name: String(payload.practitionerName || t("defaultPractitionerName")),
            date: String(payload.scheduledDate ?? ""),
            time: String(payload.scheduledTime ?? ""),
          }),
          href: String(payload.discoveryPath ?? "/discovery"),
        };
      case "booking_expired_practitioner":
        return {
          title: tLife("expiredPractitionerTitle"),
          description: tLife("expiredPractitionerDescription", {
            name: String(payload.patientName || t("defaultPatientName")),
            date: String(payload.scheduledDate ?? ""),
            time: String(payload.scheduledTime ?? ""),
          }),
          href: "/dashboard",
        };
      case "booking_expired_admin":
        return {
          title: tLife("expiredAdminTitle"),
          description: tLife("expiredAdminDescription", {
            practitioner: String(payload.practitionerName || t("defaultPractitionerName")),
            patient: String(payload.patientName || t("defaultPatientName")),
            date: String(payload.scheduledDate ?? ""),
            time: String(payload.scheduledTime ?? ""),
          }),
          href: "/admin/treatments",
        };
      // Terms §10 — the patient cancelled; a late one is still paid once approved.
      case "booking_canceled_by_patient":
        return {
          title: payload.late ? tLife("lateCanceledByPatientTitle") : tLife("canceledByPatientTitle"),
          description: tLife(
            payload.late ? "lateCanceledByPatientDescription" : "canceledByPatientDescription",
            {
              name: String(payload.patientName || t("defaultPatientName")),
              date: String(payload.scheduledDate ?? ""),
              time: String(payload.scheduledTime ?? ""),
            }
          ),
          href: "/dashboard",
        };
      // Terms §10.4 — the therapist cancelled a confirmed session.
      case "booking_canceled_by_practitioner":
        return {
          title: tLife("canceledByPractitionerTitle"),
          description: tLife("canceledByPractitionerDescription", {
            name: String(payload.practitionerName || t("defaultPractitionerName")),
            date: String(payload.scheduledDate ?? ""),
            time: String(payload.scheduledTime ?? ""),
          }),
          href: String(payload.discoveryPath ?? "/discovery"),
        };
      case "booking_canceled_by_practitioner_admin":
        return {
          title: tLife("canceledByPractitionerAdminTitle"),
          description: tLife("canceledByPractitionerAdminDescription", {
            practitioner: String(payload.practitionerName || t("defaultPractitionerName")),
            patient: String(payload.patientName || t("defaultPatientName")),
            date: String(payload.scheduledDate ?? ""),
            time: String(payload.scheduledTime ?? ""),
          }),
          href: "/admin/treatments",
        };
      // Terms §6.2 / Agreement §7.2, §8.2 — outcome reports and their review.
      case "outcome_report_submitted":
        return {
          title: tLife("reportSubmittedTitle"),
          description: tLife(`reportSubmitted.${outcomeKind(payload.kind)}`, {
            practitioner: String(payload.practitionerName || t("defaultPractitionerName")),
            patient: String(payload.patientName || t("defaultPatientName")),
            date: String(payload.scheduledDate ?? ""),
          }),
          href: "/admin/pending#outcome-reports",
        };
      case "outcome_report_reviewed": {
        const approved = payload.decision === "approved";
        const summary = tLife(
          `${approved ? "reportApproved" : "reportRejected"}.${outcomeKind(payload.kind)}`,
          {
            patient: String(payload.patientName || t("defaultPatientName")),
            date: String(payload.scheduledDate ?? ""),
          }
        );
        return {
          title: approved ? tLife("reportApprovedTitle") : tLife("reportRejectedTitle"),
          description: payload.note
            ? `${summary} ${tLife("reviewNote", { note: String(payload.note) })}`
            : summary,
          href: "/dashboard",
        };
      }
      case "booking_no_show_recorded":
        return {
          title: tLife("noShowRecordedTitle"),
          description: tLife("noShowRecordedDescription", {
            name: String(payload.practitionerName || t("defaultPractitionerName")),
            date: String(payload.scheduledDate ?? ""),
          }),
          href: "/my-treatments",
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
      // Agreement §18.2 — Heali suspended the therapist, or lifted it.
      case "practitioner_suspended":
        return {
          title: tPrac("suspendedTitle"),
          description: tPrac("suspendedDescription", { reason: String(payload.reason ?? "—") }),
          href: String(payload.actionUrl ?? "/dashboard"),
        };
      case "practitioner_unsuspended":
        return {
          title: tPrac("unsuspendedTitle"),
          description: tPrac("unsuspendedDescription"),
          href: String(payload.actionUrl ?? "/dashboard"),
        };
      // PRD §7.2 — sent to the therapist the moment they submit.
      case "profile_under_review":
        return {
          title: tPrac("underReviewTitle"),
          description: tPrac("underReviewDescription"),
          href: String(payload.actionUrl ?? "/profile"),
        };
      // #53 — the photo arrived after approval, and the profile went live.
      case "profile_published":
        return {
          title: tPrac("publishedTitle"),
          description: tPrac("publishedDescription"),
          href: String(payload.actionUrl ?? "/profile"),
        };
      // PRD §7.3 — a change an approved therapist can't make themselves.
      case "practitioner_change_request":
        return {
          title: tPrac("changeRequestTitle"),
          description: tPrac("changeRequestDescription", {
            name: String(payload.practitionerName || t("defaultPractitionerName")),
            message: String(payload.message ?? ""),
          }),
          href: payload.practitionerId
            ? `/admin/practitioners/${String(payload.practitionerId)}`
            : "/admin/practitioners",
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
      // Client notes 2026-10-19 — "book an intro meeting" on /business.
      case "business_meeting_requested":
        return {
          title: t("meetingRequestTitle"),
          description: t("meetingRequestDescription", {
            name: String(payload.fullName ?? ""),
            company: String(payload.companyName ?? ""),
            size: String(payload.teamSize ?? ""),
          }),
          href: "/admin/b2b-analytics",
        };
      // Agreement §7.4 — a session's payout withheld while Heali looks into it,
      // and released again.
      case "payout_hold_added":
        return {
          title: tPlus("notifications.holdAddedTitle"),
          description: tPlus("notifications.holdAddedDescription", {
            date: String(payload.scheduledDate ?? ""),
            reason: String(payload.reason ?? ""),
          }),
          href: "/income",
        };
      case "payout_hold_released":
        return {
          title: tPlus("notifications.holdReleasedTitle"),
          description: tPlus("notifications.holdReleasedDescription", {
            date: String(payload.scheduledDate ?? ""),
          }),
          href: "/income",
        };
      // Agreement §7.5 — an offset against the next payment, and its withdrawal.
      case "payout_offset_added":
        return {
          title: tPlus("notifications.offsetAddedTitle"),
          description: tPlus("notifications.offsetAddedDescription", {
            amount: String(payload.amount ?? ""),
            reason: String(payload.reason ?? ""),
          }),
          href: "/income",
        };
      case "payout_offset_released":
        return {
          title: tPlus("notifications.offsetReleasedTitle"),
          description: tPlus("notifications.offsetReleasedDescription", {
            amount: String(payload.amount ?? ""),
          }),
          href: "/income",
        };
      // Agreement §3.1–3.2 — Heali approved or removed a track.
      case "track_updated": {
        const track = payload.track === "package" ? "package" : "private";
        const state = payload.approved ? "On" : "Off";
        // Client notes 2026-10-25 — an approval or invite names its packages.
        const packages = Array.isArray(payload.packageNames) ? payload.packageNames.join(", ") : "";
        return {
          title: tPlus("notifications.trackTitle"),
          description:
            track === "package" && payload.approved && packages
              ? tTrack(payload.invited ? "notifInvited" : "notifApproved", { packages })
              : tPlus(`notifications.${track}Track${state}`),
          href: String(payload.actionUrl ?? "/profile"),
        };
      }
      // Terms §8.5 — a family member shared their package with this reader.
      case "package_shared":
        return {
          title: tPkg("notifSharedTitle"),
          description: tPkg("notifSharedDescription", {
            name: String(payload.holderName || tPkg("familyMemberFallback")),
            packageName: String(payload.packageName ?? ""),
          }),
          href: "/wallet",
        };
      // Terms §9 — a package cancellation waits for the team.
      case "package_cancellation_requested":
        return {
          title: tPkg("notifCancelRequestedTitle"),
          description: tPkg("notifCancelRequestedDescription", {
            name: String(payload.requesterName || t("defaultPatientName")),
            packageName: String(payload.packageName ?? ""),
            amount: String(payload.amount ?? ""),
          }),
          href: "/admin/refund-requests",
        };
      // Terms §8.6 — worded for whoever reads it: the payer (the refund is
      // theirs), the requester, or a gift's recipient the buyer cancelled on.
      case "package_cancellation_approved":
        return {
          title: tPkg("notifCancelApprovedTitle"),
          description: payload.canceledByBuyer
            ? tPkg("notifCancelApprovedByBuyer", { packageName: String(payload.packageName ?? "") })
            : payload.isPayer
              ? tPkg("notifCancelApprovedPayer", {
                  packageName: String(payload.packageName ?? ""),
                  amount: String(payload.amount ?? ""),
                })
              : tPkg("notifCancelApprovedRequester", { packageName: String(payload.packageName ?? "") }),
          href: "/wallet",
        };
      case "package_cancellation_rejected":
        return {
          title: tPkg("notifCancelRejectedTitle"),
          description: tPkg("notifCancelRejectedDescription", {
            packageName: String(payload.packageName ?? ""),
          }),
          href: "/wallet",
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
          <button type="button" onClick={onClose} aria-label={tCommon("close")}>
            <X className="size-5 text-muted-foreground" aria-hidden />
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
