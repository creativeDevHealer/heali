"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale, getTranslations } from "next-intl/server";
import { localisedName, type LocalisableName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { publishPractitionerIfReady } from "@/lib/practitioners/publication";
import { changeOwnPassword } from "@/lib/auth/password-change";
import { checkUploadBase64, uploadProblemMessage } from "@/lib/storage/upload-validation";

export interface PractitionerProfileData {
  name: string;
  email: string;
  phone: string;
  city: string;
  clinicCities: string[];
  domainNames: string[];
  specialtyNames: string[];
  price: number;
  pricingModel: string;
  languages: string[];
  bio: string;
  certificationDescription: string;
  /** PRD §7.3 — after approval, bio and languages change through admin only. */
  verificationStatus: string;
  /** Note #53 — approved but held off the site until a photo is uploaded. */
  isPubliclyVisible: boolean;
  qrCodeUrl: string;
  profilePhotoUrl: string;
  /**
   * Original file names of the uploaded certificates, by URL. The certificates
   * themselves belong to treatment-type blocks (one per type, note #19); the
   * block stores only the URL, and the upload route kept the name here.
   */
  certificateNames: Record<string, string>;
  bankName: string;
  bankAccountNumber: string;
  bankBranchNumber: string;
  bankNumber: string;
  /** #47 — determines what kind of receipt admin should expect. */
  vatStatus: string;
  /** #59 / #70 — required before an invoice can be generated. */
  businessNumber: string;
  /** #42 — participation in the package model. */
  packageModelEnabled: boolean;
  /**
   * Agreement §3.1 — Heali's approval for the packages track. The switch above
   * is the therapist's request; they're on the track only with both.
   */
  packageTrackApproved: boolean;
}

export async function fetchProfileData(): Promise<PractitionerProfileData | null> {
  const locale = (await getLocale()) as Locale;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const admin = createAdminClient();

  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("*")
    .eq("user_id", user.id)
    .single();

  if (!profile) return null;

  // Bank details live in a separate admin/service-role-only table.
  const { data: bank } = await admin
    .from("practitioner_bank_details")
    .select("bank_name, bank_account_number, bank_branch_number, bank_number, vat_status, business_number")
    .eq("practitioner_id", profile.id)
    .maybeSingle();

  const { data: userData } = await admin
    .from("users")
    .select("full_name, email")
    .eq("id", user.id)
    .single();

  // Fetch domain/specialty names
  const domainIds = (profile.domain_ids as string[]) ?? [];
  const specialtyIds = (profile.specialty_ids as string[]) ?? [];
  let domainNames: string[] = [];
  let specialtyNames: string[] = [];

  // Both lists are read back by the therapist on their own profile, so they
  // follow that reader's language and fall back to Hebrew when untranslated.
  if (domainIds.length > 0) {
    const { data } = await admin.from("treatment_domains").select("name, name_en").in("id", domainIds);
    domainNames = (data ?? []).map((d: LocalisableName) => localisedName(d, locale));
  }
  if (specialtyIds.length > 0) {
    const { data } = await admin.from("specialties").select("name, name_en").in("id", specialtyIds);
    specialtyNames = (data ?? []).map((s: LocalisableName) => localisedName(s, locale));
  }

  // Certificate file names. This used to list the storage folder, which also
  // held every file ever uploaded and later replaced, with a trash icon that did
  // nothing. The page now lists the certificate each treatment type actually
  // carries; this only supplies their original names.
  const { data: documents } = await admin
    .from("practitioner_documents")
    .select("file_url, file_name")
    .eq("practitioner_id", profile.id);
  const certificateNames: Record<string, string> = Object.fromEntries(
    (documents ?? []).map((d: { file_url: string; file_name: string | null }) => [
      d.file_url,
      d.file_name ?? "",
    ])
  );

  return {
    name: userData?.full_name ?? "",
    email: userData?.email ?? "",
    phone: profile.phone ?? "",
    city: profile.city ?? "",
    clinicCities: (profile.clinic_cities as string[]) ?? [],
    domainNames,
    specialtyNames,
    price: Number(profile.price),
    pricingModel: profile.pricing_model,
    languages: (profile.languages as string[]) ?? [],
    bio: profile.bio ?? "",
    certificationDescription: profile.certification_description ?? "",
    verificationStatus: (profile.verification_status as string) ?? "draft",
    isPubliclyVisible: Boolean(profile.is_publicly_visible),
    qrCodeUrl: profile.qr_code_url ?? "",
    profilePhotoUrl: profile.profile_photo_url ?? "",
    certificateNames,
    bankName: bank?.bank_name ?? "",
    vatStatus: bank?.vat_status ?? "",
    businessNumber: bank?.business_number ?? "",
    packageModelEnabled: Boolean(profile.package_model_enabled),
    packageTrackApproved: Boolean(profile.package_track_approved),
    bankAccountNumber: bank?.bank_account_number ?? "",
    bankBranchNumber: bank?.bank_branch_number ?? "",
    bankNumber: bank?.bank_number ?? "",
  };
}

export async function updateBankDetails(params: {
  bankName: string;
  bankAccountNumber: string;
  bankBranchNumber: string;
  bankNumber: string;
  vatStatus?: string;
  businessNumber?: string;
}) {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id")
    .eq("user_id", user.id)
    .single();
  if (!profile) return { success: false, error: t("profileNotFound") };

  const { error } = await admin
    .from("practitioner_bank_details")
    .upsert(
      {
        practitioner_id: profile.id,
        bank_name: params.bankName.trim() || null,
        bank_account_number: params.bankAccountNumber.trim() || null,
        bank_branch_number: params.bankBranchNumber.trim() || null,
        bank_number: params.bankNumber.trim() || null,
        vat_status: params.vatStatus?.trim() || null,
        business_number: params.businessNumber?.trim() || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "practitioner_id" }
    );

  if (error) return { success: false, error: t("bankDetailsUpdateFailed") };
  return { success: true };
}

export async function updatePrice(price: string) {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const priceNum = Number(price);
  if (!Number.isFinite(priceNum) || priceNum < 0) {
    return { success: false, error: t("invalidPrice") };
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("practitioner_profiles")
    .update({ price, updated_at: new Date().toISOString() })
    .eq("user_id", user.id);

  if (error) return { success: false, error: t("priceUpdateFailed") };
  return { success: true };
}

// Heali-package practitioners are all priced at a flat rate (140₪) per the
// onboarding pricing step. Joining flips both the model and the price.
const HEALI_PACKAGE_PRICE = "140";

export async function joinHealiPackages() {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const admin = createAdminClient();
  const { error } = await admin
    .from("practitioner_profiles")
    .update({
      pricing_model: "per_heali_package",
      price: HEALI_PACKAGE_PRICE,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", user.id);

  if (error) return { success: false, error: t("joinPackagesFailed") };
  return { success: true };
}

export async function uploadAvatar(base64Data: string, fileExt: string, mimeType: string) {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  // PRD §12.1 — `fileExt` and `mimeType` are whatever the browser sent, so
  // neither is used: the photo is checked from its own bytes (JPEG, PNG or
  // WebP, up to 5 MB) and stored under what it really is.
  void fileExt;
  void mimeType;
  const upload = checkUploadBase64(base64Data, "image");
  if (!upload.ok) {
    return { success: false, error: await uploadProblemMessage(upload.problem, "image") };
  }

  const admin = createAdminClient();
  const path = `${user.id}/avatar.${upload.extension}`;

  // Create avatars bucket if needed
  await admin.storage.createBucket("avatars", { public: true }).catch(() => {});

  // Upload (overwrite existing)
  const { error: uploadError } = await admin.storage
    .from("avatars")
    .upload(path, upload.buffer, { contentType: upload.contentType, upsert: true });

  if (uploadError) return { success: false, error: uploadError.message };

  const { data: { publicUrl } } = admin.storage.from("avatars").getPublicUrl(path);

  // Update profile
  await admin.from("practitioner_profiles").update({
    profile_photo_url: publicUrl,
    updated_at: new Date().toISOString(),
  }).eq("user_id", user.id);

  // #53 — the page now uploads through /api/upload-avatar, which does this
  // too; kept here so no photo path leaves an approved therapist unpublished.
  await publishPractitionerIfReady(user.id);

  return { success: true, url: publicUrl };
}

export async function updatePassword(currentPassword: string, newPassword: string) {
  // Verified server-side and rate-limited per account, on a throwaway session
  // so the one the therapist is using isn't replaced (lib/auth/password-change).
  return changeOwnPassword(currentPassword, newPassword);
}
