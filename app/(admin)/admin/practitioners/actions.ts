"use server";

import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { sendEmail } from "@/lib/email/client";
import { practitionerApprovedEmail, practitionerRejectedEmail } from "@/lib/email/templates";
import { localeForUser } from "@/lib/email/locale";
import { applyManagedLifecycleCopy } from "@/lib/email/managed-lifecycle";
import { practitionerSuspensionEmail } from "@/lib/email/practitioner-templates";
import { practitionerQrImageUrl, practitionerScanUrl } from "@/lib/qr/practitioner-qr";
import { publicSiteUrl } from "@/lib/site-url";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedNameMap,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { trackStateOf, type Track, type TrackState } from "@/lib/tracks";
import {
  fetchOfferedScope,
  fetchTrackPackageCatalogue,
  namedPackages,
} from "@/lib/packages/track-request";
import {
  isPackageRelevantTo,
  type NamedPackage,
  type TrackPackageOption,
} from "@/lib/packages/track-packages";
import { logAdminAction } from "@/lib/admin/audit";
import { isMissingColumnError } from "@/lib/supabase/schema-errors";
import { AWAITING_APPROVAL_STATUSES } from "@/lib/bookings/lifecycle";
import { PAYOUT_ELIGIBILITY_COLUMNS, isEarned } from "@/lib/payouts/eligibility";

interface ActionResult {
  success: boolean;
  error?: string;
}

/**
 * Fields an admin can edit while reviewing a profile, in the two languages the
 * "what changed" list has to be rendered in.
 *
 * `key` is the `actionLabels` key behind the admin's own toast, which follows
 * the request locale like the rest of the panel. `he`/`en` are read by the
 * therapist in the approval email, and that one has no request locale to follow
 * — it is written in whichever language the therapist stored on themselves,
 * which has nothing to do with the admin who pressed approve.
 */
const FIELD_LABELS: Record<string, { key: string } & Record<Locale, string>> = {
  phone: { key: "fieldPhone", he: "טלפון", en: "Phone" },
  city: { key: "fieldCity", he: "עיר", en: "City" },
  clinic_cities: { key: "fieldClinicCities", he: "ערי קליניקה", en: "Clinic cities" },
  clinic_addresses: { key: "fieldClinicAddresses", he: "כתובות קליניקה", en: "Clinic addresses" },
  home_visits: { key: "fieldHomeVisits", he: "טיפולי בית", en: "Home visits" },
  domain_ids: { key: "fieldDomains", he: "תחומי טיפול", en: "Treatment types" },
  specialty_ids: { key: "fieldSpecialties", he: "התמחויות", en: "Specialities" },
  pricing_model: { key: "fieldPricingModel", he: "מודל תמחור", en: "Pricing model" },
  price: { key: "fieldPrice", he: "מחיר", en: "Price" },
  languages: { key: "fieldLanguages", he: "שפות", en: "Languages" },
  bio: { key: "fieldBio", he: "ביוגרפיה", en: "Bio" },
};

export interface PractitionerEdits {
  phone?: string;
  city?: string;
  clinic_cities?: string[];
  clinic_addresses?: string[];
  home_visits?: boolean;
  domain_ids?: string[];
  specialty_ids?: string[];
  pricing_model?: string;
  price?: string;
  languages?: string[];
  bio?: string;
}

export interface AdminPractitioner {
  id: string;
  userId: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  domainNames: string[];
  status: string;
  createdAt: string;
  isPubliclyVisible: boolean;
  /** Removed by admin — hidden from the site and unable to log in. */
  isRemoved: boolean;
  /**
   * Suspended by admin (Agreement §18.2) — hidden from the site and closed to
   * new bookings, but still able to log in.
   */
  isSuspended: boolean;
}

export async function fetchAllPractitioners(statusFilter?: string): Promise<AdminPractitioner[]> {
  await requireAdmin();
  const supabase = createAdminClient();
  const locale = (await getLocale()) as Locale;

  // `*` rather than a column list so `suspended_at` is read without naming a
  // column a database before the content migration doesn't have.
  let query = supabase
    .from("practitioner_profiles")
    .select(`
      *,
      users!inner (full_name, email, is_blocked)
    `)
    .order("created_at", { ascending: false });

  if (statusFilter && statusFilter !== "all") {
    query = query.eq("verification_status", statusFilter);
  }

  const { data } = await query;

  const allDomainIds = [...new Set((data ?? []).flatMap((p: Record<string, unknown>) => (p.domain_ids as string[]) || []))];
  let domainMap: Record<string, string> = {};
  if (allDomainIds.length > 0) {
    const { data: domains } = await supabase.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).in("id", allDomainIds);
    domainMap = Object.fromEntries(localisedNameMap(domains ?? [], locale));
  }

  return (data ?? []).map((p: Record<string, unknown>) => {
    const user = p.users as unknown as { full_name: string; email: string; is_blocked: boolean };
    const domainIds = (p.domain_ids as string[]) || [];
    return {
      id: p.id as string,
      userId: p.user_id as string,
      name: user.full_name,
      email: user.email,
      phone: (p.phone as string) ?? "",
      city: (p.city as string) ?? "",
      domainNames: domainIds.map((id: string) => domainMap[id]).filter(Boolean),
      status: p.verification_status as string,
      createdAt: p.created_at as string,
      isPubliclyVisible: p.is_publicly_visible as boolean,
      isRemoved: Boolean(user.is_blocked),
      isSuspended: Boolean(p.suspended_at),
    };
  });
}

/**
 * Remove a therapist, or bring them back — admin requirements 2026-09 ("how
 * does the admin remove a therapist?").
 *
 * Removal hides the profile from the site and blocks the account from logging
 * in; nothing is deleted, so the booking, payout and review history stays
 * intact. Restoring re-enables the login and republishes the profile if it was
 * approved and has a photo (the publication rule from note #53).
 */
export async function setPractitionerRemoved(
  practitionerId: string,
  removed: boolean
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("user_id, verification_status, profile_photo_url")
    .eq("id", practitionerId)
    .maybeSingle();
  if (!profile) return { success: false, error: t("practitionerNotFound") };

  const visible =
    !removed && profile.verification_status === "approved" && Boolean(profile.profile_photo_url);
  const [{ error: userError }, { error: profileError }] = await Promise.all([
    admin
      .from("users")
      .update({ is_blocked: removed, updated_at: new Date().toISOString() })
      .eq("id", profile.user_id),
    admin
      .from("practitioner_profiles")
      .update({ is_publicly_visible: visible, updated_at: new Date().toISOString() })
      .eq("id", practitionerId),
  ]);
  if (userError || profileError) return { success: false, error: t("practitionerUpdateFailed") };
  return { success: true };
}

/**
 * Suspend a therapist, or lift the suspension — Therapist Agreement §18.2.
 *
 * Suspension hides the profile from the site and closes it to new bookings
 * (every public read and the booking page require `is_publicly_visible`), but,
 * unlike removal, the therapist can still log in: to see their bookings, their
 * income, and what they need to fix. Sessions already booked are not cancelled;
 * an admin does that from the treatments list if it's needed.
 *
 * `suspended_at` arrives with db/migrations/2026-10-content.sql, whose trigger
 * also keeps a suspended profile unpublished whoever writes the row. Lifting it
 * republishes on the same rule as everywhere else: approved, with a photo, and
 * not removed.
 */
export async function setPractitionerSuspended(
  practitionerId: string,
  suspended: boolean,
  reason = ""
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const tPlus = await getTranslations("contentPlus.practitioners");
  const adminUser = await requireAdmin();
  const admin = createAdminClient();

  const note = reason.trim();
  if (suspended && note.length < 3) return { success: false, error: tPlus("suspendReasonRequired") };

  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("*, users!inner(full_name, is_blocked)")
    .eq("id", practitionerId)
    .maybeSingle();
  if (!profile) return { success: false, error: t("practitionerNotFound") };
  if (!("suspended_at" in profile)) return { success: false, error: tPlus("suspendUnavailable") };

  const user = profile.users as unknown as { full_name: string; is_blocked: boolean | null };
  const now = new Date().toISOString();
  const visible =
    !suspended &&
    profile.verification_status === "approved" &&
    Boolean(profile.profile_photo_url) &&
    !user.is_blocked;
  const { error } = await admin
    .from("practitioner_profiles")
    .update({
      suspended_at: suspended ? now : null,
      suspension_reason: suspended ? note : null,
      is_publicly_visible: visible,
      updated_at: now,
    })
    .eq("id", practitionerId);
  if (error) {
    if (isMissingColumnError(error)) return { success: false, error: tPlus("suspendUnavailable") };
    console.error("[setPractitionerSuspended] update failed:", error);
    return { success: false, error: tPlus("suspendFailed") };
  }

  await logAdminAction({
    adminId: adminUser.id,
    entityType: "practitioner",
    entityId: practitionerId,
    action: suspended ? "suspend" : "unsuspend",
    details: { name: user.full_name, reason: note || null },
  });

  // Agreement §18.2 — the therapist is told, in the app and by email, in their
  // own language. Best-effort: the suspension itself has gone through.
  try {
    const userId = profile.user_id as string;
    await admin.from("notifications").insert({
      user_id: userId,
      type: suspended ? "practitioner_suspended" : "practitioner_unsuspended",
      payload: { reason: note || null, actionUrl: "/dashboard" },
    });
    const { data: account } = await admin.from("users").select("email").eq("id", userId).maybeSingle();
    if (account?.email) {
      const email = practitionerSuspensionEmail({
        practitionerName: user.full_name,
        suspended,
        reason: note || null,
        locale: await localeForUser(userId),
      });
      await sendEmail({ to: account.email as string, subject: email.subject, html: email.html });
    }
  } catch (err) {
    console.error("[setPractitionerSuspended] notify failed:", err);
  }
  return { success: true };
}

/** Why a therapist can't be deleted — every count must be 0 to delete. */
export interface PractitionerDeletionCheck {
  canDelete: boolean;
  /** Waiting for approval, or booked and not yet over. */
  activeSessions: number;
  /** Earned by the therapist and not paid out yet. */
  unpaidSessions: number;
  /** Past sessions, payments, invoices and payout offsets Heali has to keep. */
  financialRecords: number;
}

/** Payment states in which money moved, or is owed against a package. */
const MONEY_PAYMENT_STATUSES = ["charged", "paid", "refunded", "credited"];

async function deletionCheck(
  admin: ReturnType<typeof createAdminClient>,
  practitionerId: string
): Promise<PractitionerDeletionCheck> {
  const [bookingsRes, invoicesRes, adjustmentsRes] = await Promise.all([
    admin
      .from("bookings")
      .select(`id, status, payment_status, paid_out_at, ${PAYOUT_ELIGIBILITY_COLUMNS}`)
      .eq("practitioner_id", practitionerId),
    admin
      .from("practitioner_invoices")
      .select("id", { count: "exact", head: true })
      .eq("practitioner_id", practitionerId),
    admin
      .from("payout_adjustments")
      .select("id", { count: "exact", head: true })
      .eq("practitioner_id", practitionerId),
  ]);
  // Fail closed: a check that couldn't run never allows a deletion.
  if (bookingsRes.error || invoicesRes.error || adjustmentsRes.error) {
    console.error("[deletionCheck] query failed:", bookingsRes.error ?? invoicesRes.error ?? adjustmentsRes.error);
    throw new Error("deletion_check_failed");
  }

  const bookings = (bookingsRes.data ?? []) as Record<string, unknown>[];
  const activeStatuses: string[] = [...AWAITING_APPROVAL_STATUSES, "confirmed"];
  const activeSessions = bookings.filter((b) => activeStatuses.includes(b.status as string)).length;
  const unpaidSessions = bookings.filter((b) => isEarned(b) && !b.paid_out_at).length;
  const historyBookings = bookings.filter(
    (b) =>
      b.status === "completed" ||
      Boolean(b.paid_out_at) ||
      MONEY_PAYMENT_STATUSES.includes(b.payment_status as string)
  ).length;
  const financialRecords = historyBookings + (invoicesRes.count ?? 0) + (adjustmentsRes.count ?? 0);

  return {
    canDelete: activeSessions === 0 && unpaidSessions === 0 && financialRecords === 0,
    activeSessions,
    unpaidSessions,
    financialRecords,
  };
}

/** What stands in the way of deleting this therapist — asked before the dialog offers it. */
export async function fetchPractitionerDeletionCheck(
  practitionerId: string
): Promise<PractitionerDeletionCheck> {
  await requireAdmin();
  return deletionCheck(createAdminClient(), practitionerId);
}

/** Best effort: every file directly under `prefix` in one bucket. */
async function removeStorageFolder(
  admin: ReturnType<typeof createAdminClient>,
  bucket: string,
  prefix: string
): Promise<void> {
  try {
    const { data } = await admin.storage.from(bucket).list(prefix, { limit: 1000 });
    // Sub-folders come back without an id; nothing of this user's is nested.
    const paths = (data ?? []).filter((f) => f.id).map((f) => `${prefix}/${f.name}`);
    if (paths.length > 0) await admin.storage.from(bucket).remove(paths);
  } catch (err) {
    console.error("[removeStorageFolder] failed:", bucket, prefix, err);
  }
}

/**
 * Delete a therapist for good — Figma "מחיקת מטפל" (§27.1).
 *
 * The database cascades a therapist's deletion into their bookings, reviews,
 * invoices and payout records, which would erase patients' treatment history
 * and financial records Heali is required to keep. So deletion is refused while
 * the therapist has any active session, any session not yet paid out, or any
 * financial history at all; the admin is told why and can suspend or remove
 * them instead (both keep the history). What's left to delete is an account
 * that never got as far as a treatment — a test sign-up, a rejected applicant.
 *
 * The check runs again here, not only in the dialog: a booking can arrive
 * between opening the dialog and confirming it.
 */
export async function deletePractitioner(
  practitionerId: string
): Promise<ActionResult & { check?: PractitionerDeletionCheck }> {
  const t = await getTranslations("actionErrors");
  const tPlus = await getTranslations("contentPlus.practitioners");
  const adminUser = await requireAdmin();
  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id, user_id, users!inner(full_name, email, role)")
    .eq("id", practitionerId)
    .maybeSingle();
  if (!profile) return { success: false, error: t("practitionerNotFound") };
  const user = profile.users as unknown as { full_name: string; email: string; role: string };
  const userId = profile.user_id as string;
  // Only a therapist account goes this way — never an admin's own row.
  if (user.role !== "practitioner") return { success: false, error: tPlus("deleteFailed") };

  let check: PractitionerDeletionCheck;
  try {
    check = await deletionCheck(admin, practitionerId);
  } catch {
    return { success: false, error: tPlus("deleteFailed") };
  }
  if (!check.canDelete) return { success: false, error: tPlus("deleteBlocked"), check };

  // The users row cascades to the profile and everything hanging off it.
  const { error } = await admin.from("users").delete().eq("id", userId);
  if (error) {
    console.error("[deletePractitioner] delete failed:", error);
    return { success: false, error: tPlus("deleteFailed") };
  }

  // The login goes too, or it would sign in to an account with no role. A
  // failure here leaves a login with no Heali account behind it, which the
  // sign-up paths already know how to clear (lib/auth/orphaned-email.ts).
  const { error: authError } = await admin.auth.admin.deleteUser(userId);
  if (authError) console.error("[deletePractitioner] auth user delete failed:", authError.message, userId);

  // Their files: photos, certificates, and the client invoices / references
  // from onboarding (third parties' details — no reason to keep them).
  await Promise.all([
    removeStorageFolder(admin, "avatars", userId),
    removeStorageFolder(admin, "certificates", userId),
    removeStorageFolder(admin, "client-documents", `invoices/${userId}`),
    removeStorageFolder(admin, "client-documents", `references/${userId}`),
    removeStorageFolder(admin, "article-images", `articles/${userId}`),
  ]);

  await logAdminAction({
    adminId: adminUser.id,
    entityType: "practitioner",
    entityId: practitionerId,
    action: "delete",
    // The only record of who this was once the rows are gone.
    details: { name: user.full_name, email: user.email, userId, loginDeleted: !authError },
  });
  return { success: true };
}

/** Admin requirements 2026-09 — the clinic has a protected space (מרחב מוגן). */
export async function setPractitionerProtectedSpace(
  practitionerId: string,
  hasProtectedSpace: boolean
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const { error } = await createAdminClient()
    .from("practitioner_profiles")
    .update({ has_protected_space: hasProtectedSpace, updated_at: new Date().toISOString() })
    .eq("id", practitionerId);
  if (error) {
    console.error("[setPractitionerProtectedSpace] update failed:", error);
    return { success: false, error: t("practitionerUpdateFailed") };
  }
  return { success: true };
}

export interface PractitionerActivity {
  bookings: {
    id: string;
    patientId: string;
    patientName: string;
    scheduledDate: string;
    scheduledTime: string;
    domainName: string;
    status: string;
    price: number;
  }[];
  patients: {
    id: string;
    name: string;
    email: string;
    sessions: number;
    lastSession: string;
  }[];
}

/**
 * The treatments and patients linked to a therapist — admin requirements
 * 2026-09. The detail page used to show the profile only.
 */
export async function fetchPractitionerActivity(practitionerId: string): Promise<PractitionerActivity> {
  await requireAdmin();
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;

  const [{ data: rows }, { data: domains }] = await Promise.all([
    admin
      .from("bookings")
      .select("id, patient_id, scheduled_date, scheduled_time, status, price_at_booking, domain_id, patient:users!patient_id ( full_name, email )")
      .eq("practitioner_id", practitionerId)
      .order("scheduled_date", { ascending: false }),
    admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS),
  ]);
  const domainNames = localisedNameMap(domains ?? [], locale);

  const bookings = ((rows ?? []) as Record<string, unknown>[]).map((b) => {
    const patient = b.patient as { full_name: string; email: string } | null;
    return {
      id: b.id as string,
      patientId: b.patient_id as string,
      patientName: patient?.full_name ?? "—",
      patientEmail: patient?.email ?? "",
      scheduledDate: b.scheduled_date as string,
      scheduledTime: (b.scheduled_time as string) ?? "",
      domainName: domainNames.get(b.domain_id as string) ?? "—",
      status: b.status as string,
      price: Number(b.price_at_booking) || 0,
    };
  });

  const patients = new Map<string, PractitionerActivity["patients"][number]>();
  for (const b of bookings) {
    const existing = patients.get(b.patientId);
    if (existing) {
      existing.sessions += 1;
      if (b.scheduledDate > existing.lastSession) existing.lastSession = b.scheduledDate;
    } else {
      patients.set(b.patientId, {
        id: b.patientId,
        name: b.patientName,
        email: b.patientEmail,
        sessions: 1,
        lastSession: b.scheduledDate,
      });
    }
  }

  return {
    bookings: bookings.map(({ patientEmail: _email, ...rest }) => rest),
    patients: [...patients.values()].sort((a, b) => b.lastSession.localeCompare(a.lastSession)),
  };
}

/**
 * Approve a practitioner. Persists any admin field edits, computes the diff
 * vs the practitioner's last submitted values, generates a unique QR token,
 * and sends an email with the QR + (if applicable) the list of changed fields.
 */
export async function approvePractitioner(
  practitionerId: string,
  edits: PractitionerEdits = {}
) {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const supabase = createAdminClient();

  const { data: before } = await supabase
    .from("practitioner_profiles")
    .select("*, users!inner(full_name, email)")
    .eq("id", practitionerId)
    .single();
  if (!before) return { success: false, error: t("practitionerNotFound") };

  // Compute which submitted fields admin actually changed
  const changedKeys: string[] = [];
  const updates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(edits)) {
    if (value === undefined) continue;
    const current = (before as Record<string, unknown>)[key];
    const isEqual = Array.isArray(current) && Array.isArray(value)
      ? current.length === value.length && current.every((c, i) => c === value[i])
      : String(current ?? "") === String(value ?? "");
    if (!isEqual) {
      updates[key] = value;
      changedKeys.push(key);
    }
  }

  // Generate a stable per-practitioner QR token if not yet set.
  // Uses the global Web Crypto API (available in Node 19+ and edge runtimes)
  // to avoid the unprefixed "crypto" import that Turbopack is strict about.
  const qrToken = (before.qr_code_url as string | null) ?? crypto.randomUUID();
  updates.qr_code_url = qrToken;
  updates.verification_status = "approved";
  // #53 — a therapist with no profile photo does not appear in the therapist
  // list. Approval still goes through, but publication waits for the photo;
  // the alert below tells them what's missing.
  const hasPhoto = Boolean(before.profile_photo_url);
  updates.is_publicly_visible = hasPhoto;
  updates.updated_at = new Date().toISOString();

  const { error } = await supabase
    .from("practitioner_profiles")
    .update(updates)
    .eq("id", practitionerId);
  if (error) return { success: false, error: t("practitionerApproveFailed") };

  await supabase.from("users").update({ onboarding_completed: true }).eq("id", before.user_id);

  // #53 — approved but unpublished because there's no photo: tell them why,
  // and admin can see the same state on the practitioners list.
  if (!hasPhoto) {
    await supabase.from("notifications").insert({
      user_id: before.user_id,
      type: "profile_not_published_missing_photo",
      payload: {
        reason: "missing_profile_photo",
        actionUrl: "/profile",
      },
    });
  }

  // The QR code goes into the email as a hosted PNG: Gmail and Outlook strip
  // images embedded as data: URLs (see app/api/practitioner-qr/[token]).
  const scanUrl = practitionerScanUrl(qrToken);
  const qrImageUrl = practitionerQrImageUrl(qrToken);

  const user = before.users as unknown as { full_name: string; email: string };
  // Two renderings of the same diff: the email is read by the therapist, so it
  // follows their stored language; the returned list goes into the admin's own
  // toast and follows the request locale.
  const emailLocale = await localeForUser(before.user_id as string);
  const tLabels = await getTranslations("actionLabels");
  const emailFieldLabels = changedKeys.map((k) => FIELD_LABELS[k]?.[emailLocale] ?? k);
  const changedFieldLabels = changedKeys.map((k) =>
    FIELD_LABELS[k] ? tLabels(FIELD_LABELS[k].key) : k
  );

  // Admin can add an opening paragraph and swap the subject from /admin/email
  // (client notes 2026-10-25); it is laid above the template, which stays as is.
  const { subject, html } = await applyManagedLifecycleCopy("practitioner_approved", emailLocale, practitionerApprovedEmail({
    practitionerName: user.full_name,
    qrImageUrl,
    scanUrl,
    changedFieldLabels: emailFieldLabels,
    isPublished: hasPhoto,
    // Client notes 2026-10-25 — a gendered greeting and three links. The
    // gender as approved, including an edit the admin made just now.
    gender: ((updates.gender ?? before.gender) as string | null) ?? null,
    siteUrl: publicSiteUrl(),
    profileUrl: `${publicSiteUrl()}/practitioners/${practitionerId}`,
    agreementUrl: `${publicSiteUrl()}/practitioner-agreement`,
    locale: emailLocale,
  }));
  await sendEmail({ to: user.email, subject, html });

  return { success: true, changedFieldLabels };
}

export async function rejectPractitioner(practitionerId: string, reason: string) {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const supabase = createAdminClient();

  const { data: before } = await supabase
    .from("practitioner_profiles")
    .select("user_id, users!inner(full_name, email)")
    .eq("id", practitionerId)
    .single();
  if (!before) return { success: false, error: t("practitionerNotFound") };

  const { error } = await supabase
    .from("practitioner_profiles")
    .update({
      verification_status: "rejected",
      rejection_reason: reason,
      is_publicly_visible: false,
      updated_at: new Date().toISOString(),
    })
    .eq("id", practitionerId);
  if (error) return { success: false, error: t("practitionerRejectFailed") };

  const user = before.users as unknown as { full_name: string; email: string };
  const { subject, html } = practitionerRejectedEmail({
    practitionerName: user.full_name,
    reason,
    // Bad news in a language the therapist doesn't read is twice as bad.
    locale: await localeForUser(before.user_id as string),
  });
  await sendEmail({ to: user.email, subject, html });

  return { success: true };
}

/** A taxonomy row selected with `TAXONOMY_NAME_COLUMNS`. */
type LocalisableTaxonomyRow = { id: string; name: string; name_en: string | null };

export interface PendingTreatmentType {
  id: string;
  practitionerId: string;
  practitionerName: string;
  treatmentType: string;
  isCustomType: boolean;
  specialties: string[];
  customSpecialties: string[];
  price: number;
  certificateUrl: string | null;
  invoiceCount: number;
  createdAt: string;
}

/**
 * Treatment-type blocks awaiting admin review — therapist note #23.
 *
 * Certifications, invoices and any custom type/specialty the therapist typed
 * are all attached to a block, so one queue covers all four of the things the
 * note lists. Nothing here is on the public profile until approved.
 */
export async function fetchPendingTreatmentTypes(): Promise<PendingTreatmentType[]> {
  await requireAdmin();
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;

  const { data } = await admin
    .from("practitioner_treatment_types")
    .select(`
      id, practitioner_id, domain_id, custom_domain_name, specialty_ids,
      custom_specialty_names, price, certificate_url, invoice_urls, created_at,
      practitioner_profiles!inner ( display_name )
    `)
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  if (!data || data.length === 0) return [];

  const domainIds = [...new Set(data.map((r) => r.domain_id).filter(Boolean))] as string[];
  const specialtyIds = [...new Set(data.flatMap((r) => (r.specialty_ids as string[]) ?? []))];

  const [domainsRes, specialtiesRes] = await Promise.all([
    domainIds.length
      ? admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).in("id", domainIds)
      : Promise.resolve({ data: [] }),
    specialtyIds.length
      ? admin.from("specialties").select(TAXONOMY_NAME_COLUMNS).in("id", specialtyIds)
      : Promise.resolve({ data: [] }),
  ]);
  // A custom name the therapist typed has no English twin, so it falls through
  // to the Hebrew they wrote — which is exactly what admin needs to review.
  const byId = (rows: LocalisableTaxonomyRow[] | null) =>
    Object.fromEntries(localisedNameMap(rows ?? [], locale));
  const domainNames = byId(domainsRes.data as LocalisableTaxonomyRow[]);
  const specialtyNames = byId(specialtiesRes.data as LocalisableTaxonomyRow[]);

  return data.map((r) => {
    const profile = r.practitioner_profiles as unknown as { display_name: string | null };
    return {
      id: r.id as string,
      practitionerId: r.practitioner_id as string,
      practitionerName: profile?.display_name ?? "",
      treatmentType:
        domainNames[r.domain_id as string] ?? (r.custom_domain_name as string) ?? "",
      // A block naming a type that isn't in the taxonomy yet also promotes
      // that type on approval (#79).
      isCustomType: !r.domain_id,
      specialties: ((r.specialty_ids as string[]) ?? [])
        .map((id) => specialtyNames[id])
        .filter(Boolean),
      customSpecialties: (r.custom_specialty_names as string[]) ?? [],
      price: Number(r.price) || 0,
      certificateUrl: (r.certificate_url as string) ?? null,
      invoiceCount: ((r.invoice_urls as string[]) ?? []).length,
      createdAt: r.created_at as string,
    };
  });
}

/**
 * Approve a block, promoting anything custom it introduced.
 *
 * A custom treatment type or specialty becomes a real taxonomy row here (#79),
 * so the discovery filters pick it up automatically — that's what note #18 on
 * the patient side means by the category filter updating itself.
 */
export async function approveTreatmentType(blockId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const admin = createAdminClient();

  const { data: block } = await admin
    .from("practitioner_treatment_types")
    .select("id, practitioner_id, domain_id, custom_domain_name, specialty_ids, custom_specialty_names, certificate_url")
    .eq("id", blockId)
    .single();
  if (!block) return { success: false, error: t("notFound") };

  // PRD §8.4 — every approved treatment type is backed by a certification.
  // A therapist can now remove a certificate from a block (which sends it back
  // to review), so a pending block may arrive here without one.
  if (!block.certificate_url) {
    const tAdmin = await getTranslations("adminPlus.errors");
    return { success: false, error: tAdmin("certificateRequiredToApprove") };
  }

  let domainId = block.domain_id as string | null;

  // Promote a custom treatment type into the taxonomy, reusing an existing row
  // if an admin already created the same name in the meantime.
  if (!domainId && block.custom_domain_name) {
    const name = (block.custom_domain_name as string).trim();
    const { data: existing } = await admin
      .from("treatment_domains")
      .select("id")
      .ilike("name", name)
      .limit(1);
    if (existing && existing.length > 0) {
      domainId = existing[0].id as string;
    } else {
      const { data: created, error } = await admin
        .from("treatment_domains")
        .insert({ name, is_active: true })
        .select("id")
        .single();
      if (error) {
        console.error("[approveTreatmentType] domain insert failed:", error);
        return { success: false, error: t("treatmentDomainCreateFailed") };
      }
      domainId = created.id as string;
    }
  }

  // Same for custom specialties.
  const specialtyIds = [...((block.specialty_ids as string[]) ?? [])];
  for (const raw of ((block.custom_specialty_names as string[]) ?? [])) {
    const name = raw.trim();
    if (!name || !domainId) continue;
    const { data: existing } = await admin
      .from("specialties")
      .select("id")
      .ilike("name", name)
      .limit(1);
    if (existing && existing.length > 0) {
      specialtyIds.push(existing[0].id as string);
      continue;
    }
    const { data: created } = await admin
      .from("specialties")
      .insert({ name, domain_id: domainId, is_active: true })
      .select("id")
      .single();
    if (created) specialtyIds.push(created.id as string);
  }

  const { error } = await admin
    .from("practitioner_treatment_types")
    .update({
      status: "approved",
      domain_id: domainId,
      custom_domain_name: null,
      specialty_ids: specialtyIds,
      custom_specialty_names: [],
      updated_at: new Date().toISOString(),
    })
    .eq("id", blockId);
  if (error) {
    console.error("[approveTreatmentType] update failed:", error);
    return { success: false, error: t("approveFailed") };
  }

  // Keep the profile's domain AND specialty lists in step, so discovery's
  // category and specialty filters (and the package filter's specialist
  // packages, which match on `specialty_ids`) find what the practitioner
  // actually offers. Only ever added to: a block awaiting re-approval must not
  // take the therapist out of search in the meantime.
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("domain_ids, specialty_ids, user_id")
    .eq("id", block.practitioner_id)
    .single();
  const domains = new Set<string>((profile?.domain_ids as string[]) ?? []);
  if (domainId) domains.add(domainId);
  const specialties = new Set<string>((profile?.specialty_ids as string[]) ?? []);
  for (const id of specialtyIds) specialties.add(id);
  const { error: syncError } = await admin
    .from("practitioner_profiles")
    .update({ domain_ids: [...domains], specialty_ids: [...specialties] })
    .eq("id", block.practitioner_id);
  if (syncError) console.error("[approveTreatmentType] profile sync failed:", syncError);

  if (profile?.user_id) {
    await admin.from("notifications").insert({
      user_id: profile.user_id,
      type: "treatment_type_approved",
      payload: { blockId },
    });
  }

  return { success: true };
}

/** Reject a block — it stays off the public profile and the therapist is told. */
export async function rejectTreatmentType(
  blockId: string,
  reason: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const admin = createAdminClient();

  const { data: block } = await admin
    .from("practitioner_treatment_types")
    .select("practitioner_id")
    .eq("id", blockId)
    .single();

  const { error } = await admin
    .from("practitioner_treatment_types")
    .update({ status: "rejected", updated_at: new Date().toISOString() })
    .eq("id", blockId);
  if (error) return { success: false, error: t("rejectFailed") };

  if (block) {
    const { data: profile } = await admin
      .from("practitioner_profiles")
      .select("user_id")
      .eq("id", block.practitioner_id)
      .single();
    if (profile?.user_id) {
      await admin.from("notifications").insert({
        user_id: profile.user_id,
        type: "treatment_type_rejected",
        payload: { blockId, reason: reason.trim() || null },
      });
    }
  }
  return { success: true };
}

/** The Terms' default session length (§11.2); anything else needs Heali's say-so. */
const DEFAULT_SESSION_MINUTES = 55;

export interface AdminTreatmentTypeBlock {
  id: string;
  status: "pending" | "approved" | "rejected";
  treatmentType: string;
  isCustomType: boolean;
  specialties: string[];
  customSpecialties: string[];
  price: number;
  durationMinutes: number;
  /** Terms §11.2 — a session shorter (or longer) than 55 minutes needs explicit approval. */
  nonStandardDuration: boolean;
  certificateUrl: string | null;
  invoiceUrls: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * One therapist's treatment-type blocks, every status, pending first — the
 * review panel on the admin therapist page (therapist note #23). Everything the
 * admin decides on is here: the type, specialties, price, session length, the
 * certificate and the client invoices behind the price.
 */
export async function fetchPractitionerTreatmentTypes(
  practitionerId: string
): Promise<AdminTreatmentTypeBlock[]> {
  await requireAdmin();
  const admin = createAdminClient();
  const locale = (await getLocale()) as Locale;

  const { data } = await admin
    .from("practitioner_treatment_types")
    // `*` so `duration_minutes` is read without naming a column a database
    // before the booking-options migration doesn't have.
    .select("*")
    .eq("practitioner_id", practitionerId)
    .order("created_at", { ascending: true });
  const rows = (data ?? []) as Record<string, unknown>[];
  if (rows.length === 0) return [];

  const domainIds = [...new Set(rows.map((r) => r.domain_id as string).filter(Boolean))];
  const specialtyIds = [...new Set(rows.flatMap((r) => (r.specialty_ids as string[]) ?? []))];
  const [domainsRes, specialtiesRes] = await Promise.all([
    domainIds.length
      ? admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).in("id", domainIds)
      : Promise.resolve({ data: [] }),
    specialtyIds.length
      ? admin.from("specialties").select(TAXONOMY_NAME_COLUMNS).in("id", specialtyIds)
      : Promise.resolve({ data: [] }),
  ]);
  const domainNames = localisedNameMap((domainsRes.data ?? []) as LocalisableTaxonomyRow[], locale);
  const specialtyNames = localisedNameMap((specialtiesRes.data ?? []) as LocalisableTaxonomyRow[], locale);

  const order: Record<string, number> = { pending: 0, rejected: 1, approved: 2 };
  return rows
    .map((r) => {
      const duration = Number(r.duration_minutes) || DEFAULT_SESSION_MINUTES;
      const status = (["pending", "approved", "rejected"].includes(r.status as string)
        ? r.status
        : "pending") as AdminTreatmentTypeBlock["status"];
      return {
        id: r.id as string,
        status,
        treatmentType:
          domainNames.get(r.domain_id as string) ?? (r.custom_domain_name as string) ?? "—",
        isCustomType: !r.domain_id,
        specialties: ((r.specialty_ids as string[]) ?? [])
          .map((id) => specialtyNames.get(id))
          .filter((name): name is string => Boolean(name)),
        customSpecialties: (r.custom_specialty_names as string[]) ?? [],
        price: Number(r.price) || 0,
        durationMinutes: duration,
        nonStandardDuration: duration !== DEFAULT_SESSION_MINUTES,
        certificateUrl: (r.certificate_url as string) ?? null,
        invoiceUrls: ((r.invoice_urls as string[]) ?? []).filter(Boolean),
        createdAt: r.created_at as string,
        updatedAt: (r.updated_at as string) ?? (r.created_at as string),
      };
    })
    .sort((a, b) => order[a.status] - order[b.status] || a.createdAt.localeCompare(b.createdAt));
}

/**
 * What the admin tracks panel shows: the track facts, plus — client notes
 * 2026-10-25 — the packages the request names and the ones Heali approved, and
 * the catalogue to choose from when inviting (relevant packages first).
 */
export interface AdminTrackView extends TrackState {
  requestedPackages: NamedPackage[];
  approvedPackages: NamedPackage[];
  packageOptions: (TrackPackageOption & { relevant: boolean })[];
}

/** Tracks — Agreement §3.1–3.2. Where a therapist stands on each. */
export async function fetchPractitionerTracks(practitionerId: string): Promise<AdminTrackView | null> {
  await requireAdmin();
  const { data: row } = await createAdminClient()
    .from("practitioner_profiles")
    // `*` so this keeps working before the tracks / request migrations.
    .select("*")
    .eq("id", practitionerId)
    .maybeSingle();
  if (!row) return null;
  const state = trackStateOf(row);
  if (!state.packageChoiceSupported) {
    return { ...state, requestedPackages: [], approvedPackages: [], packageOptions: [] };
  }

  const locale = (await getLocale()) as Locale;
  const [catalogue, offered] = await Promise.all([
    fetchTrackPackageCatalogue(locale),
    fetchOfferedScope(practitionerId, row),
  ]);
  const packageOptions = catalogue
    .map((p) => ({ ...p, relevant: isPackageRelevantTo(p, offered) }))
    .sort((a, b) => Number(b.relevant) - Number(a.relevant));
  return {
    ...state,
    requestedPackages: namedPackages(state.requestedPackageIds, catalogue),
    approvedPackages: namedPackages(state.approvedPackageIds, catalogue),
    packageOptions,
  };
}

/**
 * Approve a therapist for a track, or take them off it — Agreement §3.1–3.2.
 * Takes effect at once, like the other admin switches on the page. The
 * packages track also needs the therapist's own request (lib/tracks.ts); an
 * approval given before they ask simply waits for it.
 *
 * Client notes 2026-10-25 — approving the packages track records which
 * packages: `packageIds` when the admin chose them (an invite, or a request
 * that names none), otherwise the ones the request names. An invite has to
 * name a package. Before the request migration it is the bare switch.
 *
 * The therapist is told either way: a track decides which bookings they get.
 */
export async function setPractitionerTrack(
  practitionerId: string,
  track: Track,
  approved: boolean,
  packageIds?: string[]
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const admin = createAdminClient();
  const column = track === "package" ? "package_track_approved" : "private_track_approved";
  const update: Record<string, unknown> = { [column]: approved, updated_at: new Date().toISOString() };
  let packageNames: string[] = [];
  let invited = false;

  if (track === "package") {
    const { data: row } = await admin
      .from("practitioner_profiles")
      .select("*")
      .eq("id", practitionerId)
      .maybeSingle();
    const state = row ? trackStateOf(row) : null;
    if (row && state?.packageChoiceSupported) {
      if (approved) {
        // Names in the therapist's language — they go into their notification.
        const catalogue = await fetchTrackPackageCatalogue(await localeForUser(row.user_id as string));
        const chosen = namedPackages(packageIds ?? state.requestedPackageIds, catalogue);
        if (chosen.length === 0 && catalogue.length > 0) {
          const tTrack = await getTranslations("packageTrack");
          return { success: false, error: tTrack("adminChooseError") };
        }
        update.approved_package_ids = chosen.map((p) => p.id);
        packageNames = chosen.map((p) => p.name);
        invited = !state.packageRequested;
      } else {
        update.approved_package_ids = [];
      }
    }
  }

  // Conditioned on the value changing, so a double-click can't notify twice.
  const { data: changed, error } = await admin
    .from("practitioner_profiles")
    .update(update)
    .eq("id", practitionerId)
    .neq(column, approved)
    .select("user_id");
  if (error) {
    console.error("[setPractitionerTrack] update failed:", error);
    return { success: false, error: t("practitionerUpdateFailed") };
  }

  if (changed && changed.length > 0) {
    const { error: notifyError } = await admin.from("notifications").insert({
      user_id: changed[0].user_id as string,
      type: "track_updated",
      payload: {
        track,
        approved,
        actionUrl: "/profile",
        // The notification names the packages, and says when it is an invite.
        ...(packageNames.length > 0 ? { packageNames } : {}),
        ...(invited ? { invited: true } : {}),
      },
    });
    if (notifyError) console.error("[setPractitionerTrack] notification failed:", notifyError);
  }
  return { success: true };
}

/**
 * A therapist already on the packages track asked to join more packages —
 * client notes 2026-10-25. Approves the requested ones not yet approved and
 * tells the therapist which.
 */
export async function approveRequestedPackages(practitionerId: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const admin = createAdminClient();
  const { data: row } = await admin
    .from("practitioner_profiles")
    .select("*")
    .eq("id", practitionerId)
    .maybeSingle();
  const state = row ? trackStateOf(row) : null;
  if (!row || !state?.packageChoiceSupported || !state.packageApproved) {
    return { success: false, error: t("practitionerUpdateFailed") };
  }

  const catalogue = await fetchTrackPackageCatalogue(await localeForUser(row.user_id as string));
  const added = namedPackages(
    state.requestedPackageIds.filter((id) => !state.approvedPackageIds.includes(id)),
    catalogue
  );
  if (added.length === 0) return { success: true };

  const { data: changed, error } = await admin
    .from("practitioner_profiles")
    .update({
      approved_package_ids: [...new Set([...state.approvedPackageIds, ...added.map((p) => p.id)])],
      updated_at: new Date().toISOString(),
    })
    .eq("id", practitionerId)
    .eq("package_track_approved", true)
    .select("user_id");
  if (error) {
    console.error("[approveRequestedPackages] update failed:", error);
    return { success: false, error: t("practitionerUpdateFailed") };
  }
  if (changed && changed.length > 0) {
    const { error: notifyError } = await admin.from("notifications").insert({
      user_id: changed[0].user_id as string,
      type: "track_updated",
      payload: { track: "package", approved: true, actionUrl: "/profile", packageNames: added.map((p) => p.name) },
    });
    if (notifyError) console.error("[approveRequestedPackages] notification failed:", notifyError);
  }
  return { success: true };
}

export interface PractitionerFullEdits extends PractitionerEdits {
  full_name?: string;
  /** The login and contact address — client notes 2026-10-25. */
  email?: string;
  display_name?: string;
  business_number?: string;
  vat_status?: string;
  bank_name?: string;
  bank_number?: string;
  bank_branch_number?: string;
  bank_account_number?: string;
}

/**
 * Edit a therapist's details at any point — therapist note T80.
 *
 * Distinct from `approvePractitioner`, which also takes edits: that one only
 * runs while a profile is awaiting a decision, so an approved therapist's
 * details were previously uneditable from the admin panel. This one carries no
 * status change and works whatever state the profile is in.
 *
 * The name lives on `users`, the taxonomy and contact details on
 * `practitioner_profiles`, and the business/bank fields on
 * `practitioner_bank_details` — one action writes all three so admin doesn't
 * have to know that split.
 */
export async function updatePractitionerDetails(
  practitionerId: string,
  edits: PractitionerFullEdits
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const supabase = createAdminClient();

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("user_id")
    .eq("id", practitionerId)
    .maybeSingle();
  if (!profile) return { success: false, error: t("practitionerNotFound") };

  const {
    full_name,
    email,
    display_name,
    business_number,
    vat_status,
    bank_name,
    bank_number,
    bank_branch_number,
    bank_account_number,
    ...profileEdits
  } = edits;

  if (Object.keys(profileEdits).length > 0) {
    const { error } = await supabase
      .from("practitioner_profiles")
      .update({
        ...profileEdits,
        ...(display_name !== undefined ? { display_name: display_name.trim() } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", practitionerId);
    if (error) {
      console.error("[updatePractitionerDetails] profile update failed:", error);
      return { success: false, error: t("profileUpdateFailed") };
    }
  } else if (display_name !== undefined) {
    await supabase
      .from("practitioner_profiles")
      .update({ display_name: display_name.trim(), updated_at: new Date().toISOString() })
      .eq("id", practitionerId);
  }

  // Client notes 2026-10-25 — admin needs to correct a practitioner's email.
  // It is their login, so it changes in auth first (confirmed, like the
  // patient-side edit in admin/patients) and then on the users row.
  if (email !== undefined) {
    const nextEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(nextEmail)) {
      return { success: false, error: t("invalidEmailAddress") };
    }
    const { data: current } = await supabase
      .from("users")
      .select("email")
      .eq("id", profile.user_id)
      .maybeSingle();
    if (current && (current.email as string).toLowerCase() !== nextEmail) {
      const { error } = await supabase.auth.admin.updateUserById(profile.user_id as string, {
        email: nextEmail,
        email_confirm: true,
      });
      if (error) {
        const taken = (error.message ?? "").toLowerCase().includes("already");
        return { success: false, error: taken ? t("emailAlreadyInUse") : t("profileDetailsUpdateFailed") };
      }
      const { error: rowError } = await supabase
        .from("users")
        .update({ email: nextEmail, updated_at: new Date().toISOString() })
        .eq("id", profile.user_id);
      if (rowError) return { success: false, error: t("profileDetailsUpdateFailed") };
    }
  }

  if (full_name !== undefined) {
    const name = full_name.trim();
    if (name.length < 2) return { success: false, error: t("fullNameTooShort") };
    const { error } = await supabase
      .from("users")
      .update({ full_name: name })
      .eq("id", profile.user_id);
    if (error) return { success: false, error: t("nameUpdateFailed") };
  }

  const bankEdits = {
    ...(business_number !== undefined ? { business_number: business_number.trim() || null } : {}),
    ...(vat_status !== undefined ? { vat_status: vat_status || null } : {}),
    ...(bank_name !== undefined ? { bank_name: bank_name.trim() || null } : {}),
    ...(bank_number !== undefined ? { bank_number: bank_number.trim() || null } : {}),
    ...(bank_branch_number !== undefined
      ? { bank_branch_number: bank_branch_number.trim() || null }
      : {}),
    ...(bank_account_number !== undefined
      ? { bank_account_number: bank_account_number.trim() || null }
      : {}),
  };

  if (Object.keys(bankEdits).length > 0) {
    const { error } = await supabase.from("practitioner_bank_details").upsert(
      {
        practitioner_id: practitionerId,
        ...bankEdits,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "practitioner_id" }
    );
    if (error) {
      console.error("[updatePractitionerDetails] bank update failed:", error);
      return { success: false, error: t("profileDetailsUpdateFailed") };
    }
  }

  return { success: true };
}

/** The taxonomy options behind the treatment-type and specialty pickers (T80). */
export async function fetchTaxonomyOptions(): Promise<{
  domains: { id: string; name: string }[];
  specialties: { id: string; name: string; domainId: string }[];
}> {
  await requireAdmin();
  const supabase = createAdminClient();
  const locale = (await getLocale()) as Locale;
  const [{ data: domains }, { data: specialties }] = await Promise.all([
    supabase.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).eq("is_active", true).order("name"),
    supabase
      .from("specialties")
      .select("id, name, name_en, domain_id")
      .eq("is_active", true)
      .order("name"),
  ]);
  return {
    domains: (domains ?? []).map((d) => ({ id: d.id as string, name: localisedName(d, locale) })),
    specialties: (specialties ?? []).map((s) => ({
      id: s.id as string,
      name: localisedName(s, locale),
      domainId: s.domain_id as string,
    })),
  };
}

/** The business and bank details, for the admin edit form (T80). */
export async function fetchPractitionerBusiness(practitionerId: string): Promise<{
  displayName: string;
  domainIds: string[];
  specialtyIds: string[];
  businessNumber: string;
  vatStatus: string;
  bankName: string;
  bankNumber: string;
  bankBranchNumber: string;
  bankAccountNumber: string;
} | null> {
  await requireAdmin();
  const supabase = createAdminClient();

  const [{ data: profile }, { data: bank }] = await Promise.all([
    supabase
      .from("practitioner_profiles")
      .select("display_name, domain_ids, specialty_ids")
      .eq("id", practitionerId)
      .maybeSingle(),
    supabase
      .from("practitioner_bank_details")
      .select("business_number, vat_status, bank_name, bank_number, bank_branch_number, bank_account_number")
      .eq("practitioner_id", practitionerId)
      .maybeSingle(),
  ]);

  if (!profile) return null;

  return {
    displayName: (profile.display_name as string) ?? "",
    domainIds: (profile.domain_ids as string[]) ?? [],
    specialtyIds: (profile.specialty_ids as string[]) ?? [],
    businessNumber: (bank?.business_number as string) ?? "",
    vatStatus: (bank?.vat_status as string) ?? "",
    bankName: (bank?.bank_name as string) ?? "",
    bankNumber: (bank?.bank_number as string) ?? "",
    bankBranchNumber: (bank?.bank_branch_number as string) ?? "",
    bankAccountNumber: (bank?.bank_account_number as string) ?? "",
  };
}

/**
 * Grant or revoke the "Recommended Therapist" badge — therapist note #54,
 * patient notes #21 and #28.
 *
 * Admin-initiated on purpose: the note is explicit that this does NOT go
 * through the pending-approvals queue, so there is no request to approve and
 * no reviewer — a toggle takes effect immediately.
 *
 * Turning it on notifies the therapist ("Heali has marked you as a Recommended
 * Therapist"). Turning it off is silent: telling someone the badge was taken
 * away serves nobody, and the note only asks for a notification on activation.
 */
export async function setPractitionerRecommended(
  practitionerId: string,
  isRecommended: boolean
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  // Throws on a non-admin caller, same as every other action in this file.
  await requireAdmin();

  const admin = createAdminClient();

  // Conditioned on the value actually changing, so a double-click or a repeated
  // request updates no rows and cannot fire a second notification.
  const { data: changed, error } = await admin
    .from("practitioner_profiles")
    .update({ is_recommended: isRecommended, updated_at: new Date().toISOString() })
    .eq("id", practitionerId)
    .neq("is_recommended", isRecommended)
    .select("user_id");

  if (error) {
    console.error("[setPractitionerRecommended] update failed:", error);
    return { success: false, error: t("practitionerUpdateFailed") };
  }

  // No rows means it already held this value — a no-op, not a failure.
  if (isRecommended && changed && changed.length > 0) {
    const userId = changed[0].user_id as string;
    const { error: notifyError } = await admin.from("notifications").insert({
      user_id: userId,
      type: "recommended_badge_granted",
      payload: { actionUrl: "/profile" },
    });
    if (notifyError) {
      // The badge is granted either way; a missed notification is not worth
      // failing the action over.
      console.error("[setPractitionerRecommended] notification failed:", notifyError);
    }
  }

  return { success: true };
}
