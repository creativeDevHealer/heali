"use server";

import QRCode from "qrcode";
import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { sendEmail } from "@/lib/email/client";
import { practitionerApprovedEmail, practitionerRejectedEmail } from "@/lib/email/templates";
import { localeForUser } from "@/lib/email/locale";
import { publicSiteUrl } from "@/lib/site-url";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedNameMap,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { fetchTrackState, type Track, type TrackState } from "@/lib/tracks";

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
}

export async function fetchAllPractitioners(statusFilter?: string): Promise<AdminPractitioner[]> {
  await requireAdmin();
  const supabase = createAdminClient();
  const locale = (await getLocale()) as Locale;

  let query = supabase
    .from("practitioner_profiles")
    .select(`
      id, user_id, phone, city, domain_ids, verification_status,
      is_publicly_visible, created_at,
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

  // Generate QR PNG (data URL) for the email
  const siteUrl = publicSiteUrl();
  const scanUrl = `${siteUrl}/scan/${qrToken}`;
  const qrPngDataUrl = await QRCode.toDataURL(scanUrl, {
    width: 480,
    margin: 2,
    color: { dark: "#21544E", light: "#FFFFFF" },
  });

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

  const { subject, html } = practitionerApprovedEmail({
    practitionerName: user.full_name,
    qrPngDataUrl,
    scanUrl,
    changedFieldLabels: emailFieldLabels,
    locale: emailLocale,
  });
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
    .select("id, practitioner_id, domain_id, custom_domain_name, specialty_ids, custom_specialty_names")
    .eq("id", blockId)
    .single();
  if (!block) return { success: false, error: t("notFound") };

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

/** Tracks — Agreement §3.1–3.2. Where a therapist stands on each. */
export async function fetchPractitionerTracks(practitionerId: string): Promise<TrackState | null> {
  await requireAdmin();
  return fetchTrackState(practitionerId);
}

/**
 * Approve a therapist for a track, or take them off it — Agreement §3.1–3.2.
 * Takes effect at once, like the other admin switches on the page. The
 * packages track also needs the therapist's own request (lib/tracks.ts); an
 * approval given before they ask simply waits for it.
 *
 * The therapist is told either way: a track decides which bookings they get.
 */
export async function setPractitionerTrack(
  practitionerId: string,
  track: Track,
  approved: boolean
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const column = track === "package" ? "package_track_approved" : "private_track_approved";

  // Conditioned on the value changing, so a double-click can't notify twice.
  const { data: changed, error } = await createAdminClient()
    .from("practitioner_profiles")
    .update({ [column]: approved, updated_at: new Date().toISOString() })
    .eq("id", practitionerId)
    .neq(column, approved)
    .select("user_id");
  if (error) {
    console.error("[setPractitionerTrack] update failed:", error);
    return { success: false, error: t("practitionerUpdateFailed") };
  }

  if (changed && changed.length > 0) {
    const { error: notifyError } = await createAdminClient().from("notifications").insert({
      user_id: changed[0].user_id as string,
      type: "track_updated",
      payload: { track, approved, actionUrl: "/profile" },
    });
    if (notifyError) console.error("[setPractitionerTrack] notification failed:", notifyError);
  }
  return { success: true };
}

export interface PractitionerFullEdits extends PractitionerEdits {
  full_name?: string;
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
