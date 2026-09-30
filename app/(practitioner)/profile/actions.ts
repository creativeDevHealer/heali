"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale, getTranslations } from "next-intl/server";
import { localisedName, type LocalisableName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";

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
  qrCodeUrl: string;
  profilePhotoUrl: string;
  certificates: { name: string; url: string; size: string }[];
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

  // Fetch certificates from storage
  const certificates: { name: string; url: string; size: string }[] = [];
  const { data: files } = await admin.storage.from("certificates").list(user.id);
  if (files) {
    for (const file of files) {
      const { data: urlData } = admin.storage.from("certificates").getPublicUrl(`${user.id}/${file.name}`);
      const sizeStr = file.metadata?.size
        ? file.metadata.size > 1024 * 1024
          ? `${(file.metadata.size / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.round(file.metadata.size / 1024)} KB`
        : "";
      certificates.push({ name: file.name, url: urlData.publicUrl, size: sizeStr });
    }
  }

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
    qrCodeUrl: profile.qr_code_url ?? "",
    profilePhotoUrl: profile.profile_photo_url ?? "",
    certificates,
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

  const admin = createAdminClient();
  const path = `${user.id}/avatar.${fileExt}`;
  const buffer = Buffer.from(base64Data, "base64");

  // Create avatars bucket if needed
  await admin.storage.createBucket("avatars", { public: true }).catch(() => {});

  // Upload (overwrite existing)
  const { error: uploadError } = await admin.storage
    .from("avatars")
    .upload(path, buffer, { contentType: mimeType, upsert: true });

  if (uploadError) return { success: false, error: uploadError.message };

  const { data: { publicUrl } } = admin.storage.from("avatars").getPublicUrl(path);

  // Update profile
  await admin.from("practitioner_profiles").update({
    profile_photo_url: publicUrl,
    updated_at: new Date().toISOString(),
  }).eq("user_id", user.id);

  return { success: true, url: publicUrl };
}

export async function updatePassword(currentPassword: string, newPassword: string) {
  const t = await getTranslations("actionErrors");
  const supabase = await createClient();

  // Verify current password by trying to sign in
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return { success: false, error: t("notSignedIn") };

  const { error: signInError } = await supabase.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  });

  if (signInError) return { success: false, error: t("currentPasswordIncorrect") };

  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) return { success: false, error: error.message };
  return { success: true };
}
