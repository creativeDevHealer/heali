"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicSiteUrl } from "@/lib/site-url";
import { sendEmail } from "@/lib/email/client";
import { practitionerAgreementCopyEmail } from "@/lib/email/templates";
import { practitionerUnderReviewEmail } from "@/lib/email/practitioner-templates";
import { isMissingColumnError } from "@/lib/supabase/schema-errors";
import { trackStateOf } from "@/lib/tracks";
import { fetchTrackPackageCatalogue } from "@/lib/packages/track-request";
import type { PackageTrackOptions } from "@/lib/packages/track-packages";
import { localeForUser } from "@/lib/email/locale";
import { checkUploadBase64, uploadProblemMessage } from "@/lib/storage/upload-validation";
import { getLocale, getTranslations } from "next-intl/server";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  type LocalisableName,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import {
  DEFAULT_SESSION_MINUTES,
  MAX_SESSION_MINUTES,
  MIN_SESSION_MINUTES,
  isValidSessionMinutes,
  sessionMinutes,
} from "@/lib/availability/duration";

interface ActionResult {
  success: boolean;
  error?: string;
}

// Helper: get current user ID via server client, write via admin client
async function getAuthUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? null;
}

/**
 * PRD §7.3 — once approved, profile fields are locked: the price changes
 * through treatment-type approval (saveTreatmentTypes), and everything else is
 * a request to admin from the profile page. The wizard redirects an approved
 * therapist away, but these actions are callable on their own, and they write
 * straight to the live profile with the service-role client — so each one
 * checks here too. Returns the error to hand back, or null when editing is
 * allowed (draft, rejected, and while under review).
 */
async function lockedAfterApprovalError(userId: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .from("practitioner_profiles")
    .select("verification_status")
    .eq("user_id", userId)
    .maybeSingle();
  if (data?.verification_status !== "approved") return null;
  const t = await getTranslations("practitionerPlus.onboarding");
  return t("lockedAfterApproval");
}

export interface OnboardingBankDetails {
  bankName: string;
  bankAccountNumber: string;
  bankBranchNumber: string;
  bankNumber: string;
  vatStatus: string;
  businessNumber: string;
}

export async function fetchOnboardingBankDetails(): Promise<OnboardingBankDetails | null> {
  const userId = await getAuthUserId();
  if (!userId) return null;
  const admin = createAdminClient();
  const { data: profile } = await admin.from("practitioner_profiles")
    .select("id").eq("user_id", userId).maybeSingle();
  if (!profile) return null;
  const { data } = await admin.from("practitioner_bank_details")
    .select("bank_name, bank_account_number, bank_branch_number, bank_number, vat_status, business_number")
    .eq("practitioner_id", profile.id).maybeSingle();
  return {
    bankName: data?.bank_name ?? "",
    bankAccountNumber: data?.bank_account_number ?? "",
    bankBranchNumber: data?.bank_branch_number ?? "",
    bankNumber: data?.bank_number ?? "",
    vatStatus: data?.vat_status ?? "",
    businessNumber: data?.business_number ?? "",
  };
}

export async function saveOnboardingBankDetails(values: OnboardingBankDetails): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const tBank = await getTranslations("practitionerPlus.onboarding");
  const userId = await getAuthUserId();
  if (!userId) return { success: false, error: t("notSignedIn") };
  const locked = await lockedAfterApprovalError(userId);
  if (locked) return { success: false, error: locked };

  const bankName = values.bankName.trim();
  const bankAccountNumber = values.bankAccountNumber.trim();
  const bankBranchNumber = values.bankBranchNumber.trim();
  const bankNumber = values.bankNumber.trim();
  const businessNumber = values.businessNumber.trim();
  if (!bankName || bankName.length > 100 || !/^\d{4,20}$/.test(bankAccountNumber) ||
      !/^\d{1,5}$/.test(bankBranchNumber) || !/^\d{1,3}$/.test(bankNumber) ||
      !["exempt", "registered", "company"].includes(values.vatStatus) ||
      !/^\d{8,9}$/.test(businessNumber)) {
    return { success: false, error: tBank("bankDetailsRequired") };
  }

  const admin = createAdminClient();
  const { data: profile } = await admin.from("practitioner_profiles")
    .select("id").eq("user_id", userId).maybeSingle();
  if (!profile) return { success: false, error: t("profileNotFound") };
  const { error } = await admin.from("practitioner_bank_details").upsert({
    practitioner_id: profile.id,
    bank_name: bankName,
    bank_account_number: bankAccountNumber,
    bank_branch_number: bankBranchNumber,
    bank_number: bankNumber,
    vat_status: values.vatStatus,
    business_number: businessNumber,
    updated_at: new Date().toISOString(),
  }, { onConflict: "practitioner_id" });
  if (error) return { success: false, error: t("bankDetailsUpdateFailed") };
  return { success: true };
}

export async function saveDomains(domainIds: string[]): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const userId = await getAuthUserId();
  if (!userId) return { success: false, error: t("notSignedIn") };
  const locked = await lockedAfterApprovalError(userId);
  if (locked) return { success: false, error: locked };

  const admin = createAdminClient();
  const { error } = await admin
    .from("practitioner_profiles")
    .update({ domain_ids: domainIds, onboarding_step: 2 })
    .eq("user_id", userId);

  if (error) return { success: false, error: t("saveDomainsFailed") };
  return { success: true };
}

export async function saveSpecialties(specialtyIds: string[]): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const userId = await getAuthUserId();
  if (!userId) return { success: false, error: t("notSignedIn") };
  const locked = await lockedAfterApprovalError(userId);
  if (locked) return { success: false, error: locked };

  const admin = createAdminClient();
  const { error } = await admin
    .from("practitioner_profiles")
    .update({ specialty_ids: specialtyIds, onboarding_step: 3 })
    .eq("user_id", userId);

  if (error) return { success: false, error: t("saveSpecialtiesFailed") };
  return { success: true };
}

export async function savePricing(
  pricingModel: string,
  price: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const userId = await getAuthUserId();
  if (!userId) return { success: false, error: t("notSignedIn") };

  const priceNum = Number(price);
  if (!Number.isFinite(priceNum) || priceNum < 0) {
    return { success: false, error: t("invalidPrice") };
  }
  // After approval the price moves only through treatment-type approval.
  const locked = await lockedAfterApprovalError(userId);
  if (locked) return { success: false, error: locked };

  const admin = createAdminClient();
  const { error } = await admin
    .from("practitioner_profiles")
    .update({ pricing_model: pricingModel, price, onboarding_step: 4 })
    .eq("user_id", userId);

  if (error) return { success: false, error: t("savePricingFailed") };
  return { success: true };
}

export interface ClientInvoiceRow {
  fileUrl: string;
  fileName: string;
  clientName: string;
  clientPhone: string; // local part, without +972
}

export async function saveClientInvoices(
  invoices: ClientInvoiceRow[]
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const userId = await getAuthUserId();
  if (!userId) return { success: false, error: t("notSignedIn") };
  const locked = await lockedAfterApprovalError(userId);
  if (locked) return { success: false, error: locked };

  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", userId)
    .single();
  if (!profile) return { success: false, error: t("profileNotFound") };

  // Replace-all: simpler than per-slot reconcile and the count is fixed at 5.
  await admin.from("practitioner_client_invoices").delete().eq("practitioner_id", profile.id);

  const rows = invoices.map((inv, i) => ({
    practitioner_id: profile.id,
    slot_index: i,
    file_url: inv.fileUrl,
    file_name: inv.fileName,
    client_name: inv.clientName,
    client_phone: inv.clientPhone,
  }));

  if (rows.length > 0) {
    const { error: insertError } = await admin
      .from("practitioner_client_invoices")
      .insert(rows);
    if (insertError) return { success: false, error: t("saveInvoicesFailed") };
  }

  // Bump onboarding_step to 6 — next step is client references.
  const { error } = await admin
    .from("practitioner_profiles")
    .update({ onboarding_step: 6 })
    .eq("user_id", userId);

  if (error) return { success: false, error: t("saveInvoicesFailed") };
  return { success: true };
}

export interface ClientReferenceRow {
  fileUrl: string;
  fileName: string;
  clientName: string;
  clientPhone: string; // local part, without +972
}

export async function saveClientReferences(
  references: ClientReferenceRow[]
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const userId = await getAuthUserId();
  if (!userId) return { success: false, error: t("notSignedIn") };
  const locked = await lockedAfterApprovalError(userId);
  if (locked) return { success: false, error: locked };

  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", userId)
    .single();
  if (!profile) return { success: false, error: t("profileNotFound") };

  await admin.from("practitioner_client_references").delete().eq("practitioner_id", profile.id);

  const rows = references.map((ref, i) => ({
    practitioner_id: profile.id,
    slot_index: i,
    file_url: ref.fileUrl,
    file_name: ref.fileName,
    client_name: ref.clientName,
    client_phone: ref.clientPhone,
  }));

  if (rows.length > 0) {
    const { error: insertError } = await admin
      .from("practitioner_client_references")
      .insert(rows);
    if (insertError) return { success: false, error: t("saveReferencesFailed") };
  }

  // Bump onboarding_step to 7 — next step is languages.
  const { error } = await admin
    .from("practitioner_profiles")
    .update({ onboarding_step: 7 })
    .eq("user_id", userId);

  if (error) return { success: false, error: t("saveReferencesFailed") };
  return { success: true };
}

export async function fetchClientReferences(): Promise<ClientReferenceRow[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  if (!profile) return [];

  const { data: rows } = await supabase
    .from("practitioner_client_references")
    .select("file_url, file_name, client_name, client_phone, slot_index")
    .eq("practitioner_id", profile.id)
    .order("slot_index", { ascending: true });

  return (rows ?? []).map((r: { file_url: string; file_name: string; client_name: string; client_phone: string }) => ({
    fileUrl: r.file_url,
    fileName: r.file_name,
    clientName: r.client_name,
    clientPhone: r.client_phone,
  }));
}

export async function fetchClientInvoices(): Promise<ClientInvoiceRow[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  if (!profile) return [];

  const { data: rows } = await supabase
    .from("practitioner_client_invoices")
    .select("file_url, file_name, client_name, client_phone, slot_index")
    .eq("practitioner_id", profile.id)
    .order("slot_index", { ascending: true });

  return (rows ?? []).map((r: { file_url: string; file_name: string; client_name: string; client_phone: string }) => ({
    fileUrl: r.file_url,
    fileName: r.file_name,
    clientName: r.client_name,
    clientPhone: r.client_phone,
  }));
}

export async function saveLanguages(languages: string[]): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const userId = await getAuthUserId();
  if (!userId) return { success: false, error: t("notSignedIn") };
  // PRD §7.3 — languages are on the live profile; after approval they change
  // through admin only.
  const locked = await lockedAfterApprovalError(userId);
  if (locked) return { success: false, error: locked };

  const admin = createAdminClient();
  // No onboarding_step write: the wizard now resumes from what is actually
  // saved, and the old step numbers (8 here) pointed at a 10-step wizard that
  // no longer exists.
  const { error } = await admin
    .from("practitioner_profiles")
    .update({ languages })
    .eq("user_id", userId);

  if (error) return { success: false, error: t("saveLanguagesFailed") };
  return { success: true };
}

export async function saveBio(
  bio: string,
  certificationDescription?: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const userId = await getAuthUserId();
  if (!userId) return { success: false, error: t("notSignedIn") };
  // PRD §7.3 — the bio is the live public text; see saveLanguages.
  const locked = await lockedAfterApprovalError(userId);
  if (locked) return { success: false, error: locked };

  const admin = createAdminClient();
  // No onboarding_step write — see saveLanguages.
  const payload: Record<string, unknown> = { bio };
  if (certificationDescription !== undefined) {
    payload.certification_description = certificationDescription;
  }
  const { error } = await admin
    .from("practitioner_profiles")
    .update(payload)
    .eq("user_id", userId);

  if (error) return { success: false, error: t("saveBioFailed") };
  return { success: true };
}

export async function saveAgreement(): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const userId = await getAuthUserId();
  if (!userId) return { success: false, error: t("notSignedIn") };
  // The signature an approval was based on stays as it was signed.
  const locked = await lockedAfterApprovalError(userId);
  if (locked) return { success: false, error: locked };

  const admin = createAdminClient();
  const signedAt = new Date();

  // Ticking the box is the signature — the client’s own agreement text has
  // been on screen since 2026-09-16, so the timestamp is recorded for real.
  const update: Record<string, unknown> = {
    onboarding_step: 10,
    agreement_signed_at: signedAt.toISOString(),
  };

  const { error } = await admin
    .from("practitioner_profiles")
    .update(update)
    .eq("user_id", userId);

  if (error) return { success: false, error: t("agreementSaveFailed") };

  // Best-effort: email the practitioner a copy of what they just signed.
  // Failure here doesn't block the save — we don't want to bounce them out
  // of onboarding just because Resend hiccuped or the API key isn't set.
  try {
    const { data: userRow } = await admin
      .from("users")
      .select("full_name, email")
      .eq("id", userId)
      .single();

    if (userRow?.email) {
      // The therapist who signed is also the reader, but the language still
      // comes from what they stored rather than from this request — a copy of a
      // signed agreement can be re-read long after the browser has moved on.
      const emailLocale = await localeForUser(userId);
      const { subject, html } = practitionerAgreementCopyEmail({
        practitionerName: userRow.full_name ?? "",
        signedAt: signedAt.toLocaleDateString(emailLocale === "en" ? "en-GB" : "he-IL"),
        agreementUrl: `${publicSiteUrl()}/practitioner-agreement`,
        locale: emailLocale,
      });
      await sendEmail({ to: userRow.email, subject, html });
    }
  } catch (err) {
    console.error("[saveAgreement] agreement copy email failed:", err);
  }

  return { success: true };
}

export async function submitForApproval(): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  // Use admin client for DB updates to bypass RLS
  const admin = createAdminClient();

  // Verify completeness + a valid status transition before submitting.
  const { data: prof } = await admin
    .from("practitioner_profiles")
    .select("id, bio, languages, profile_photo_url, agreement_signed_at, verification_status")
    .eq("user_id", user.id)
    .single();
  if (!prof) return { success: false, error: t("profileNotFound") };
  if (!["draft", "rejected"].includes(prof.verification_status)) {
    return { success: false, error: t("profileAlreadySubmitted") };
  }

  // Completeness is judged on what the current wizard collects: a bio and at
  // least one treatment-type block. This used to demand the profile-level
  // domain_ids and price, which only the retired domains/pricing steps ever
  // wrote — so every new therapist failed here, was never marked onboarded,
  // and was sent back to step 1 on each login.
  const { data: blocks } = await admin
    .from("practitioner_treatment_types")
    .select("price")
    .eq("practitioner_id", prof.id);
  if (!blocks?.length || !(prof.bio as string | null)?.trim()) {
    return { success: false, error: t("completeProfileBeforeSubmit") };
  }
  // The rest of what the review screen lists, each with its own message so the
  // therapist knows which step to go back to. PRD §8.4 / note #53 — the photo is
  // required: a therapist without one is never published.
  const tSubmit = await getTranslations("practitionerPlus.onboarding");
  if (!prof.profile_photo_url) return { success: false, error: tSubmit("photoRequired") };
  if (!((prof.languages as string[] | null)?.length)) {
    return { success: false, error: tSubmit("languagesRequired") };
  }
  if (!prof.agreement_signed_at) return { success: false, error: tSubmit("agreementRequired") };
  const { data: bank } = await admin.from("practitioner_bank_details")
    .select("bank_name, bank_account_number, bank_branch_number, bank_number, vat_status, business_number")
    .eq("practitioner_id", prof.id).maybeSingle();
  if (!(bank?.bank_name && bank.bank_account_number && bank.bank_branch_number &&
      bank.bank_number && bank.vat_status && bank.business_number)) {
    return { success: false, error: tSubmit("bankDetailsRequired") };
  }

  // The price shown on cards and used by the price filter is the cheapest
  // block. Treatment types reach the profile's domain_ids as admin approves
  // each block (approveTreatmentType), so an unapproved type is never
  // searchable.
  const prices = blocks.map((b: { price: unknown }) => Number(b.price)).filter((n) => n > 0);

  const now = new Date().toISOString();
  const submission = {
    verification_status: "submitted",
    ...(prices.length > 0 ? { price: Math.min(...prices) } : {}),
    updated_at: now,
  };
  // `submitted_at` is what the admin reminder measures the wait from. It comes
  // with db/migrations/2026-10-practitioner.sql; until that has run the column
  // doesn't exist, so the submission goes through without it rather than fail.
  let { error: profileError } = await admin
    .from("practitioner_profiles")
    .update({ ...submission, submitted_at: now })
    .eq("user_id", user.id);
  if (profileError && isMissingColumnError(profileError)) {
    ({ error: profileError } = await admin
      .from("practitioner_profiles")
      .update(submission)
      .eq("user_id", user.id));
  }

  if (profileError) return { success: false, error: t("profileSubmitFailed") };

  // Mark onboarding as complete
  const { error: userError } = await admin
    .from("users")
    .update({ onboarding_completed: true })
    .eq("id", user.id);

  if (userError) return { success: false, error: t("registrationCompleteFailed") };

  const { data: userRow } = await admin
    .from("users")
    .select("full_name, email")
    .eq("id", user.id)
    .maybeSingle();
  const practitionerName =
    (userRow?.full_name as string | null) ?? user.user_metadata?.full_name ?? "";

  // Create admin notification — send to all admin users
  const { data: admins } = await admin
    .from("users")
    .select("id")
    .eq("role", "admin");

  if (admins && admins.length > 0) {
    await admin.from("notifications").insert(
      admins.map((a: { id: string }) => ({
        user_id: a.id,
        type: "new_practitioner",
        payload: { practitionerName, userId: user.id },
      }))
    );
  }

  // PRD §7.2 — the therapist hears that the profile is under review, in the
  // app and by email. Best-effort: the submission itself has gone through.
  try {
    await admin.from("notifications").insert({
      user_id: user.id,
      type: "profile_under_review",
      payload: { actionUrl: "/profile" },
    });
    if (userRow?.email) {
      const { subject, html } = practitionerUnderReviewEmail({
        practitionerName,
        profileUrl: `${publicSiteUrl()}/profile`,
        locale: await localeForUser(user.id),
      });
      await sendEmail({ to: userRow.email as string, subject, html });
    }
  } catch (err) {
    console.error("[submitForApproval] under-review notice failed:", err);
  }

  return { success: true };
}

export async function fetchPractitionerProfile() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase
    .from("practitioner_profiles")
    .select("*")
    .eq("user_id", user.id)
    .single();

  return data;
}

export async function fetchDomains() {
  const locale = (await getLocale()) as Locale;
  const supabase = await createClient();
  const { data } = await supabase
    .from("treatment_domains")
    .select(TAXONOMY_NAME_COLUMNS)
    .eq("is_active", true)
    // Ordering stays on the Hebrew name so the list doesn't reshuffle per
    // reader; only the label that comes back changes language.
    .order("name");
  return (data ?? []).map((d: LocalisableName & { id: string }) => ({
    id: d.id,
    name: localisedName(d, locale),
  }));
}

/** A specialty row as read for the pickers — English name optional per row. */
type SpecialtyOption = LocalisableName & { id: string; domain_id: string };

export async function fetchSpecialties(domainIds: string[], includeIds: string[] = []) {
  const locale = (await getLocale()) as Locale;
  const supabase = await createClient();
  if (domainIds.length === 0 && includeIds.length === 0) return [];

  // Active specialties for the practitioner's chosen domains
  let active: SpecialtyOption[] = [];
  if (domainIds.length > 0) {
    const { data } = await supabase
      .from("specialties")
      .select("id, name, name_en, domain_id")
      .in("domain_id", domainIds)
      .eq("is_active", true)
      .order("name");
    active = data ?? [];
  }

  // Always include any specialties the practitioner has already saved — even
  // pending ones they submitted that haven't been approved yet
  let mine: SpecialtyOption[] = [];
  if (includeIds.length > 0) {
    const { data } = await supabase
      .from("specialties")
      .select("id, name, name_en, domain_id")
      .in("id", includeIds);
    mine = data ?? [];
  }

  // Dedupe by the Hebrew name — same specialty seeded across multiple domains
  // shows once, and which row survives must not depend on who is reading.
  const seen = new Set<string>();
  return [...active, ...mine]
    .filter((s) => {
      if (seen.has(s.name)) return false;
      seen.add(s.name);
      return true;
    })
    // Callers select by id and render `name`, so the label comes back in the
    // reader's language and falls back to Hebrew when untranslated.
    .map((s) => ({ id: s.id, name: localisedName(s, locale), domain_id: s.domain_id }));
}

/**
 * An existing taxonomy row matching what the therapist typed, in either
 * language, or null.
 *
 * The picker labels rows in the reader's language, so a therapist working in
 * English types the English name. Matching only the Hebrew `name` column would
 * miss the row and insert English text into it, which is the column the
 * questionnaire keywords and the dedupe both rely on being Hebrew.
 */
async function findTaxonomyByEitherName(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: "treatment_domains" | "specialties",
  name: string
): Promise<string | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;
  for (const column of ["name", "name_en"] as const) {
    const { data } = await supabase.from(table).select("id").ilike(column, trimmed).limit(1);
    if (data && data.length > 0) return data[0].id as string;
  }
  return null;
}

export async function addCustomDomain(name: string): Promise<{ success: boolean; id?: string; error?: string }> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  // T79 — recorded so the categories table can answer "added by whom".
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Check if already exists. Both name columns, because the picker now shows
  // English to an English reader: someone typing "Acupuncture" must land on the
  // existing row rather than insert English text into the Hebrew `name` column.
  const existing = await findTaxonomyByEitherName(supabase, "treatment_domains", name);
  if (existing) return { success: true, id: existing };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("treatment_domains")
    .insert({ name, is_active: true, created_by: user?.id ?? null })
    .select("id")
    .single();

  if (error) return { success: false, error: t("domainAddFailed") };
  return { success: true, id: data.id };
}

export async function addCustomSpecialty(
  name: string,
  domainId: string
): Promise<{ success: boolean; id?: string; error?: string }> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Reuse any existing row by this name, regardless of domain or active state.
  // Active match → instantly usable. Pending match → still tied to original
  // submitter's approval queue. Both name columns — see the helper above.
  const existing = await findTaxonomyByEitherName(supabase, "specialties", name);
  if (existing) return { success: true, id: existing };

  // New custom submission — insert as pending (is_active=false). Admin must
  // approve before it appears for other practitioners.
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("specialties")
    .insert({ name, domain_id: domainId, is_active: false, created_by: user?.id ?? null })
    .select("id")
    .single();

  if (error) return { success: false, error: t("specialtyAddFailed") };

  // Notify admins so they see something to review
  const { data: admins } = await admin.from("users").select("id").eq("role", "admin");
  if (admins && admins.length > 0) {
    await admin.from("notifications").insert(
      admins.map((a: { id: string }) => ({
        user_id: a.id,
        type: "new_specialty_pending",
        payload: { specialtyId: data.id, name },
      }))
    );
  }

  return { success: true, id: data.id };
}

export async function fetchCertificates(): Promise<{ name: string; size: string; url: string }[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];

  const { data: profile } = await supabase
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  if (!profile) return [];

  const { data: docs } = await supabase
    .from("practitioner_documents")
    .select("file_url, file_name")
    .eq("practitioner_id", profile.id)
    .order("uploaded_at", { ascending: true });

  return (docs ?? []).map((d: { file_url: string; file_name: string }) => ({
    name: d.file_name,
    size: "",
    url: d.file_url,
  }));
}

export async function deleteCertificate(fileUrl: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };
  // The documents an approval rested on. After approval a certificate comes
  // off a treatment type instead (profile page), which sends it back to review.
  const locked = await lockedAfterApprovalError(user.id);
  if (locked) return { success: false, error: locked };

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  if (!profile) return { success: false, error: t("profileNotFound") };

  const { error } = await admin
    .from("practitioner_documents")
    .delete()
    .eq("practitioner_id", profile.id)
    .eq("file_url", fileUrl);

  if (error) return { success: false, error: "שגיאה במחיקת הקובץ" };
  return { success: true };
}

export async function uploadCertificate(
  base64Data: string,
  fileExt: string,
  mimeType: string
): Promise<{
  success: boolean; url?: string; error?: string }> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  // PRD §12.1 — the certificates bucket is public, and `fileExt` / `mimeType`
  // are whatever the browser sent. The file is checked from its own bytes (a
  // PDF or a photo, up to 10 MB) and stored under what it really is.
  void fileExt;
  void mimeType;
  const upload = checkUploadBase64(base64Data, "document");
  if (!upload.ok) {
    return { success: false, error: await uploadProblemMessage(upload.problem, "document") };
  }

  // Use admin client for storage upload to bypass RLS
  const admin = createAdminClient();
  const path = `${user.id}/${Date.now()}.${upload.extension}`;

  const { error: uploadError } = await admin.storage
    .from("certificates")
    .upload(path, upload.buffer, { contentType: upload.contentType });

  if (uploadError) {
    console.error("Certificate upload error:", uploadError);
    return { success: false, error: uploadError.message };
  }

  const { data: { publicUrl } } = admin.storage.from("certificates").getPublicUrl(path);
  return { success: true, url: publicUrl };
}

export interface TreatmentTypeBlockInput {
  /** Existing block id when editing; omitted when adding a new one. */
  id?: string;
  /** Set when the therapist picked an existing taxonomy entry. */
  domainId?: string | null;
  /** Set instead when they typed a type that doesn't exist yet (#16). */
  customDomainName?: string | null;
  specialtyIds: string[];
  customSpecialtyNames: string[];
  price: number;
  certificateUrl?: string | null;
  invoiceUrls: string[];
  /**
   * Terms §4 / Agreement §9.2 — session length in minutes. 55 unless Heali
   * approves another; omitted means 55.
   */
  durationMinutes?: number;
}

export interface TreatmentTypeBlockRow extends TreatmentTypeBlockInput {
  id: string;
  status: string;
}

/** The therapist's own blocks, including pending ones. */
export async function fetchMyTreatmentTypes(): Promise<TreatmentTypeBlockRow[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  if (!profile) return [];

  const { data } = await admin
    .from("practitioner_treatment_types")
    .select("*")
    .eq("practitioner_id", profile.id)
    .order("created_at", { ascending: true });

  return (data ?? []).map((r: Record<string, unknown>) => ({
    id: r.id as string,
    domainId: (r.domain_id as string) ?? null,
    customDomainName: (r.custom_domain_name as string) ?? null,
    specialtyIds: (r.specialty_ids as string[]) ?? [],
    customSpecialtyNames: (r.custom_specialty_names as string[]) ?? [],
    price: Number(r.price) || 0,
    certificateUrl: (r.certificate_url as string) ?? null,
    invoiceUrls: (r.invoice_urls as string[]) ?? [],
    durationMinutes: sessionMinutes(r.duration_minutes),
    status: (r.status as string) ?? "pending",
  }));
}

/**
 * Replace the therapist's treatment-type blocks — therapist notes #14–#23.
 *
 * Everything a block contains (price, certificate, invoices, and any custom
 * type or specialty) goes to admin together, so a block is saved as a unit and
 * lands as `pending`. Blocks the therapist removed are deleted.
 *
 * Editing an approved block resets it to pending (#44), which takes it off the
 * public profile until an admin approves it again — the public read filters on
 * status and there is no separate approved copy. So only blocks whose content
 * actually changed are written: the profile page saves every block along with
 * bank details and the package toggle, and an untouched approved block must
 * stay live.
 */
export async function saveTreatmentTypes(
  blocks: TreatmentTypeBlockInput[]
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  if (blocks.length === 0) {
    return { success: false, error: "יש להוסיף לפחות תחום טיפול אחד" };
  }

  // #21 — every field in every block is required before proceeding.
  for (const b of blocks) {
    if (!b.domainId && !b.customDomainName?.trim()) {
      return { success: false, error: "יש לבחור תחום טיפול בכל בלוק" };
    }
    if (!Number.isFinite(b.price) || b.price <= 0) {
      return { success: false, error: "יש להזין מחיר תקין לכל תחום טיפול" };
    }
    if (b.specialtyIds.length === 0 && b.customSpecialtyNames.length === 0) {
      return { success: false, error: "יש לבחור לפחות התמחות אחת בכל תחום טיפול" };
    }
    if (!b.certificateUrl) {
      return { success: false, error: "יש להעלות תעודת הסמכה לכל תחום טיפול" };
    }
    // #20 — five consecutive invoices back the stated price.
    if ((b.invoiceUrls ?? []).filter(Boolean).length < 5) {
      return { success: false, error: "יש להעלות 5 חשבוניות לכל תחום טיפול" };
    }
    // Terms §4 — any length within bounds is stored; admin approves it with
    // the rest of the block.
    if (!isValidSessionMinutes(b.durationMinutes ?? DEFAULT_SESSION_MINUTES)) {
      const tOptions = await getTranslations("bookingOptions");
      return {
        success: false,
        error: tOptions("invalidDuration", { min: MIN_SESSION_MINUTES, max: MAX_SESSION_MINUTES }),
      };
    }
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  if (!profile) return { success: false, error: t("profileNotFound") };

  const { data: existing } = await admin
    .from("practitioner_treatment_types")
    .select("*")
    .eq("practitioner_id", profile.id);
  const existingById = new Map(
    (existing ?? []).map((r: Record<string, unknown>) => [r.id as string, r])
  );
  const existingIds = new Set(existingById.keys());
  const keptIds = new Set(blocks.map((b) => b.id).filter(Boolean) as string[]);

  for (const id of existingIds) {
    if (!keptIds.has(id)) {
      await admin.from("practitioner_treatment_types").delete().eq("id", id);
    }
  }

  for (const b of blocks) {
    const row = {
      practitioner_id: profile.id,
      domain_id: b.domainId ?? null,
      custom_domain_name: b.domainId ? null : (b.customDomainName?.trim() ?? null),
      specialty_ids: b.specialtyIds,
      custom_specialty_names: b.customSpecialtyNames,
      price: b.price,
      certificate_url: b.certificateUrl ?? null,
      invoice_urls: b.invoiceUrls,
      duration_minutes: b.durationMinutes ?? DEFAULT_SESSION_MINUTES,
      // Any edit goes back through review (#44).
      status: "pending",
      updated_at: new Date().toISOString(),
    };
    if (b.id && existingIds.has(b.id)) {
      if (sameBlockContent(existingById.get(b.id)!, row)) continue;
      await admin.from("practitioner_treatment_types").update(row).eq("id", b.id);
    } else {
      await admin.from("practitioner_treatment_types").insert(row);
    }
  }

  return { success: true };
}

/** Whether a stored block already holds exactly what is about to be saved. */
function sameBlockContent(
  stored: Record<string, unknown>,
  next: {
    domain_id: string | null;
    custom_domain_name: string | null;
    specialty_ids: string[];
    custom_specialty_names: string[];
    price: number;
    certificate_url: string | null;
    invoice_urls: string[];
    duration_minutes: number;
  }
): boolean {
  const sameList = (a: unknown, b: string[]) => {
    const left = Array.isArray(a) ? [...(a as string[])].sort() : [];
    const right = [...b].sort();
    return left.length === right.length && left.every((v, i) => v === right[i]);
  };
  return (
    ((stored.domain_id as string | null) ?? null) === next.domain_id &&
    ((stored.custom_domain_name as string | null) ?? null) === next.custom_domain_name &&
    sameList(stored.specialty_ids, next.specialty_ids) &&
    sameList(stored.custom_specialty_names, next.custom_specialty_names) &&
    Number(stored.price) === Number(next.price) &&
    ((stored.certificate_url as string | null) ?? null) === next.certificate_url &&
    sameList(stored.invoice_urls, next.invoice_urls) &&
    sessionMinutes(stored.duration_minutes) === next.duration_minutes
  );
}

/**
 * #15 — one package-model switch for the whole therapist.
 *
 * Client notes 2026-10-25 — the request names which packages: `packageIds` is
 * what the picker under the switch chose. Left out (no picker: an empty
 * catalogue, or a database before the request migration) it saves the bare
 * switch as before. Turning the switch off withdraws the whole request.
 */
export async function savePackageModel(enabled: boolean, packageIds?: string[]): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const admin = createAdminClient();
  let requested: string[] | undefined;
  if (packageIds) {
    // Only ids still in the catalogue; relevance to the therapist is a picker
    // convenience — the admin sees the names and decides.
    const ids = [...new Set(packageIds)];
    const { data: known } = ids.length > 0
      ? await admin.from("treatment_packages").select("id").in("id", ids)
      : { data: [] as { id: string }[] };
    requested = enabled ? (known ?? []).map((p) => p.id as string) : [];
    if (enabled && requested.length === 0) {
      const tTrack = await getTranslations("packageTrack");
      return { success: false, error: tTrack("chooseAtLeastOne") };
    }
  }

  // Service role, scoped to the caller's own profile: practitioner_profiles
  // is written only by the server (db/migrations/2026-10-security.sql).
  const base = { package_model_enabled: enabled, updated_at: new Date().toISOString() };
  let { error } = await admin
    .from("practitioner_profiles")
    .update(requested ? { ...base, requested_package_ids: requested } : base)
    .eq("user_id", user.id);
  // Before the request migration: the bare switch, as before.
  if (error && requested && isMissingColumnError(error)) {
    ({ error } = await admin.from("practitioner_profiles").update(base).eq("user_id", user.id));
  }
  if (error) return { success: false, error: "שגיאה בשמירה" };
  return { success: true };
}

/**
 * The packages a therapist can name in a packages-track request, with what
 * they asked for and what Heali approved — client notes 2026-10-25. The picker
 * narrows the list to the treatment types on screen (lib/packages/track-packages).
 */
export async function fetchPackageTrackOptions(): Promise<PackageTrackOptions> {
  const empty: PackageTrackOptions = {
    supported: false,
    packages: [],
    requestedIds: [],
    approvedIds: [],
    trackApproved: false,
  };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return empty;

  const locale = (await getLocale()) as Locale;
  const [{ data: profile }, packages] = await Promise.all([
    // `*` so a database before the request migration reads as "not supported".
    createAdminClient().from("practitioner_profiles").select("*").eq("user_id", user.id).maybeSingle(),
    fetchTrackPackageCatalogue(locale),
  ]);
  if (!profile) return empty;
  const state = trackStateOf(profile);
  return {
    supported: state.packageChoiceSupported,
    packages,
    requestedIds: state.requestedPackageIds,
    approvedIds: state.approvedPackageIds,
    trackApproved: state.packageApproved,
  };
}

/** #42 — the per-session figure under the package model, set by admin. */
export async function fetchPackageSessionPayout(): Promise<number> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("platform_settings")
    .select("value")
    .eq("key", "package_session_payout")
    .single();
  return Number(data?.value ?? 150);
}
