"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
import { isKnownCity } from "@/lib/constants/israel-cities";
import { formatClinicAddress, saveClinicLocations } from "@/lib/maps/clinic-locations";
import { notifyAdmins } from "@/lib/bookings/notify";
import { checkRateLimit } from "@/lib/rate-limit";
import { isMissingTableError } from "@/lib/supabase/schema-errors";

/**
 * Direct editing of the details a therapist filled in at registration —
 * client notes 2026-10-25: "I didn't see where a practitioner edits their
 * details: location, treatment types, price, content, specialties".
 *
 * Until now, once approved, these could only change through a free-text
 * "request change" to admin (PRD §7.3). The rule the repo applies elsewhere is
 * the one used here:
 *
 *  - Anything backed by documents or money — treatment types, specialties,
 *    price, certificates, client invoices — still goes back to admin approval
 *    (treatment-types-editor / saveTreatmentTypes, unchanged).
 *  - Descriptive and contact details — phone, clinic locations and home
 *    visits, languages, the "about" text and the certification description —
 *    go live at once. They are the therapist's own words and facts, admin has
 *    no document to check them against, and holding a moved clinic back would
 *    send patients to the old address. Every admin is notified with what
 *    changed (and the new text), and can revert it from the admin edit panel
 *    (#80) — post-moderation, like an article's live text while a revision is
 *    reviewed, rather than a blocking queue.
 */

export interface ClinicDraft {
  city: string;
  street: string;
  /** Present when the address was picked from Google Places. */
  lat?: number;
  lng?: number;
}

export interface ProfileDetails {
  phone: string;
  clinics: ClinicDraft[];
  homeVisits: boolean;
  languages: string[];
  bio: string;
  certificationDescription: string;
  /** Approved therapists' edits notify admin; the page says so. */
  verificationStatus: string;
}

export type ProfileDetailsPatch = Partial<Omit<ProfileDetails, "verificationStatus">>;

export interface UpdateDetailsResult {
  success: boolean;
  error?: string;
  /** The saved values, normalised the way the server stored them. */
  details?: ProfileDetails;
}

/** Field names as admin's notification lists them (profileEdit.fieldNames.*). */
type DetailField = "phone" | "clinics" | "languages" | "bio" | "certification";

const MAX_CLINICS = 10;
const MAX_STREET = 120;
const MAX_LANGUAGES = 15;
const MAX_LANGUAGE_LENGTH = 40;
// The onboarding "about" step asks for at least 50 characters (makeBioSchema).
const MIN_BIO = 50;
const MAX_BIO = 3000;
const MAX_CERTIFICATION = 2000;

/** "city - street" back to its parts; a bare hyphen in a city name stays. */
function parseClinicAddress(address: string): { city: string; street: string } {
  const separator = address.indexOf(" - ");
  return separator === -1
    ? { city: address.trim(), street: "" }
    : { city: address.slice(0, separator).trim(), street: address.slice(separator + 3).trim() };
}

async function currentPractitioner() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await createAdminClient()
    .from("practitioner_profiles")
    .select(
      "id, phone, city, clinic_cities, clinic_addresses, home_visits, languages, bio, certification_description, verification_status, display_name, users!inner ( full_name )"
    )
    .eq("user_id", user.id)
    .maybeSingle();
  return data ? { userId: user.id, row: data as Record<string, unknown> } : null;
}

async function toDetails(row: Record<string, unknown>): Promise<ProfileDetails> {
  const addresses = ((row.clinic_addresses as string[] | null) ?? []).filter(Boolean);
  // Older profiles (and some admin edits) carry cities without addresses.
  const clinics: ClinicDraft[] =
    addresses.length > 0
      ? addresses.map(parseClinicAddress)
      : ((row.clinic_cities as string[] | null) ?? [])
          .filter(Boolean)
          .map((city) => ({ city, street: "" }));

  // Keep the Places coordinates with their address, so an edit that leaves a
  // clinic alone doesn't demote its map pin to the city centre.
  if (clinics.length > 0) {
    const { data: points, error } = await createAdminClient()
      .from("practitioner_clinic_locations")
      .select("address, lat, lng")
      .eq("practitioner_id", row.id as string);
    if (error && !isMissingTableError(error)) {
      console.error("[fetchProfileDetails] clinic locations failed:", error);
    }
    const byAddress = new Map(
      (points ?? []).map((p) => [p.address as string, { lat: Number(p.lat), lng: Number(p.lng) }])
    );
    for (const clinic of clinics) {
      const point = byAddress.get(formatClinicAddress(clinic.city, clinic.street));
      if (point) Object.assign(clinic, point);
    }
  }

  return {
    phone: (row.phone as string) ?? "",
    clinics,
    homeVisits: Boolean(row.home_visits),
    languages: (row.languages as string[] | null) ?? [],
    bio: (row.bio as string) ?? "",
    certificationDescription: (row.certification_description as string) ?? "",
    verificationStatus: (row.verification_status as string) ?? "draft",
  };
}

export async function fetchProfileDetails(): Promise<ProfileDetails | null> {
  const practitioner = await currentPractitioner();
  if (!practitioner) return null;
  return toDetails(practitioner.row);
}

export async function updateProfileDetails(patch: ProfileDetailsPatch): Promise<UpdateDetailsResult> {
  const t = await getTranslations("actionErrors");
  const tEdit = await getTranslations("profileEdit.errors");
  const practitioner = await currentPractitioner();
  if (!practitioner) return { success: false, error: t("notSignedIn") };

  const before = await toDetails(practitioner.row);
  const update: Record<string, unknown> = {};
  const changed: DetailField[] = [];
  // What admin reads in the notification: the new text, not just "bio changed".
  const changes: Record<string, unknown> = {};

  if (patch.phone !== undefined) {
    const phone = patch.phone.trim();
    const digits = phone.replace(/\D/g, "");
    if (!/^[\d+\-\s()]+$/.test(phone) || digits.length < 9 || digits.length > 15) {
      return { success: false, error: tEdit("phoneInvalid") };
    }
    if (phone !== before.phone) {
      update.phone = phone;
      changed.push("phone");
      changes.phone = phone;
    }
  }

  if (patch.clinics !== undefined || patch.homeVisits !== undefined) {
    const homeVisits = patch.homeVisits ?? before.homeVisits;
    const clinics = (patch.clinics ?? before.clinics)
      .map((c) => ({ ...c, city: c.city.trim(), street: c.street.trim() }))
      .filter((c) => c.city);
    if (clinics.length > MAX_CLINICS) return { success: false, error: tEdit("tooManyClinics", { max: MAX_CLINICS }) };
    // Same rule as registration (signUpPractitioner): cities come from the
    // fixed list only — it is what patients search and filter by.
    if (clinics.some((c) => !isKnownCity(c.city))) {
      return { success: false, error: (await getTranslations("validation"))("selectCityFromList") };
    }
    if (clinics.some((c) => c.street.length > MAX_STREET)) {
      return { success: false, error: tEdit("streetTooLong", { max: MAX_STREET }) };
    }
    // Registration asks for a clinic or home visits; a profile with neither
    // can't be matched to anyone.
    if (clinics.length === 0 && !homeVisits) {
      return { success: false, error: tEdit("locationRequired") };
    }
    const cities = Array.from(new Set(clinics.map((c) => c.city)));
    const addresses = clinics.map((c) => formatClinicAddress(c.city, c.street));
    const beforeAddresses = before.clinics.map((c) => formatClinicAddress(c.city, c.street));
    if (addresses.join("|") !== beforeAddresses.join("|") || homeVisits !== before.homeVisits) {
      Object.assign(update, {
        city: cities[0] ?? "",
        clinic_cities: cities,
        clinic_addresses: addresses,
        home_visits: homeVisits,
      });
      changed.push("clinics");
      changes.clinics = addresses;
      changes.homeVisits = homeVisits;
    }
    patch = { ...patch, clinics };
  }

  if (patch.languages !== undefined) {
    const languages = Array.from(
      new Set(patch.languages.map((l) => (typeof l === "string" ? l.trim() : "")).filter(Boolean))
    );
    if (languages.length === 0) return { success: false, error: tEdit("languagesRequired") };
    if (languages.length > MAX_LANGUAGES || languages.some((l) => l.length > MAX_LANGUAGE_LENGTH)) {
      return { success: false, error: tEdit("languagesInvalid") };
    }
    if (languages.join("|") !== before.languages.join("|")) {
      update.languages = languages;
      changed.push("languages");
      changes.languages = languages;
    }
  }

  if (patch.bio !== undefined) {
    const bio = patch.bio.trim();
    if (bio.length < MIN_BIO) return { success: false, error: tEdit("bioTooShort", { min: MIN_BIO }) };
    if (bio.length > MAX_BIO) return { success: false, error: tEdit("bioTooLong", { max: MAX_BIO }) };
    if (bio !== before.bio) {
      update.bio = bio;
      changed.push("bio");
      changes.bio = bio;
    }
  }

  if (patch.certificationDescription !== undefined) {
    const text = patch.certificationDescription.trim();
    if (!text) return { success: false, error: tEdit("certificationRequired") };
    if (text.length > MAX_CERTIFICATION) {
      return { success: false, error: tEdit("certificationTooLong", { max: MAX_CERTIFICATION }) };
    }
    if (text !== before.certificationDescription) {
      update.certification_description = text;
      changed.push("certification");
      changes.certification = text;
    }
  }

  // Nothing actually different — report success without a write or a notice.
  if (changed.length === 0) return { success: true, details: before };

  const admin = createAdminClient();
  const { error } = await admin
    .from("practitioner_profiles")
    .update({ ...update, updated_at: new Date().toISOString() })
    .eq("id", practitioner.row.id as string);
  if (error) {
    console.error("[updateProfileDetails] update failed:", error);
    return { success: false, error: tEdit("saveFailed") };
  }

  // QA 2026-09-28 §4 — keep Places coordinates for the map, as registration
  // does. Best-effort; rows for addresses no longer listed are ignored on read.
  if (changed.includes("clinics") && patch.clinics) {
    await saveClinicLocations(practitioner.userId, patch.clinics);
  }

  // Live profile, so admin hears about it. Before approval admin reviews the
  // whole profile anyway. Rate-limited so a run of small saves can't flood
  // every admin's inbox; the edit itself is never blocked by it.
  if (before.verificationStatus === "approved") {
    const limit = await checkRateLimit({
      bucket: "practitioner-profile-edit-notice",
      max: 10,
      windowSeconds: 60 * 60,
      identifier: practitioner.userId,
    });
    if (limit.success) {
      const owner = practitioner.row.users as { full_name: string | null } | null;
      await notifyAdmins("practitioner_profile_updated", {
        practitionerId: practitioner.row.id,
        practitionerName:
          (practitioner.row.display_name as string | null) || owner?.full_name || null,
        fields: changed,
        changes,
      });
    }
  }

  const { data: fresh } = await admin
    .from("practitioner_profiles")
    .select(
      "id, phone, city, clinic_cities, clinic_addresses, home_visits, languages, bio, certification_description, verification_status"
    )
    .eq("id", practitioner.row.id as string)
    .maybeSingle();
  return { success: true, details: fresh ? await toDetails(fresh) : undefined };
}
