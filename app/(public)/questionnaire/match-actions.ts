"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale } from "next-intl/server";
import { TAXONOMY_NAME_COLUMNS, localisedNameMap } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { normalizeCityName } from "@/lib/constants/israel-cities";
import { areaOfCity, fetchAreas, type AreaOption } from "@/lib/search/areas";
import { practitionerCardsByIds } from "@/lib/search/cards";
import type { PractitionerCardData } from "@/components/shared/practitioner-card";

export interface AssistantMatch {
  id: string;
  name: string;
  domain: string;
  city: string;
  rating: number;
  reviewCount: number;
  price: number;
  profilePhotoUrl: string;
  /**
   * Why this therapist came up — the assistant keywords that matched.
   *
   * These are the words the decision tree and the free-text reducer produced,
   * not rows: there is no id to look an English name up by, and they are
   * Hebrew because the matching below runs against the Hebrew taxonomy names.
   * `domain` beside them IS a row, so that one is localised.
   */
  matchedOn: string[];
}

/**
 * Rank practitioners against the words the assistant produced — patient notes
 * P7 and P8.
 *
 * The keywords come from either path: the decision tree maps each answer to
 * taxonomy words, and the free-text field is reduced to the taxonomy words it
 * mentions. Both then run through the same ranking, so the two entry points
 * genuinely converge on one result set rather than two similar-looking ones.
 *
 * There is no AI provider configured, so free text is matched against the
 * treatment types and specialties that actually exist on the platform. That is
 * a real match rather than a stub, and swapping in a model later only changes
 * how text becomes keywords — the ranking below stays.
 */
export async function matchPractitioners(
  keywords: string[],
  limit = 4
): Promise<AssistantMatch[]> {
  const locale = (await getLocale()) as Locale;
  const supabase = await createClient();
  const admin = createAdminClient();

  // Where the patient lives is a tiebreaker, exactly as on the results screen:
  // their city first, then the wider area (PRD §6.2 — match by area/city).
  let patientCity = "";
  let patientAreaName = "";
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    const { data: profile } = await admin
      .from("patient_profiles")
      .select("city, area")
      .eq("user_id", user.id)
      .maybeSingle();
    patientCity = (profile?.city as string) ?? "";
    patientAreaName = (profile?.area as string) ?? "";
  }

  const [{ data: profiles }, { data: domains }, { data: specialties }, areas] = await Promise.all([
    admin
      .from("practitioner_profiles")
      .select("id, display_name, city, clinic_cities, area, price, profile_photo_url, average_rating, total_reviews, domain_ids, specialty_ids")
      .eq("verification_status", "approved")
      .eq("is_publicly_visible", true),
    admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS),
    // Specialties only ever feed the haystack below, never the card, so the
    // Hebrew name is all this query needs.
    admin.from("specialties").select("id, name"),
    patientCity || patientAreaName ? fetchAreas() : Promise.resolve<AreaOption[]>([]),
  ]);

  if (!profiles || profiles.length === 0) return [];

  // The patient's area: the one on their profile, else the one the seeded
  // area table lists their city under. A city no area lists leaves only the
  // same-city tiebreak.
  const patientArea =
    areas.find((a) => a.name === patientAreaName) ?? areaOfCity(areas, patientCity);
  const areaCities = new Set((patientArea?.cities ?? []).map(normalizeCityName));
  const homeCity = normalizeCityName(patientCity);

  const domainNames = new Map((domains ?? []).map((d) => [d.id as string, d.name as string]));
  const specialtyNames = new Map(
    (specialties ?? []).map((s) => [s.id as string, s.name as string])
  );
  // A second, display-only view of the same rows. The matching below stays on
  // the Hebrew names — the keywords are Hebrew, so translating the haystack
  // would silently stop matching anything.
  const domainDisplayNames = localisedNameMap(domains, locale);

  const needles = keywords.map((k) => k.trim()).filter(Boolean);

  const scored = profiles.map((p: Record<string, unknown>) => {
    const theirDomainIds = (p.domain_ids as string[]) ?? [];
    const theirDomains = theirDomainIds
      .map((id) => domainNames.get(id))
      .filter(Boolean) as string[];
    const theirSpecialties = ((p.specialty_ids as string[]) ?? [])
      .map((id) => specialtyNames.get(id))
      .filter(Boolean) as string[];
    const haystack = [...theirDomains, ...theirSpecialties];

    // Substring both ways: "עיסוי" should match "עיסוי רקמות עמוק", and a
    // keyword phrased more fully should still match the shorter taxonomy name.
    const matchedOn = needles.filter((needle) =>
      haystack.some((name) => name.includes(needle) || needle.includes(name))
    );

    // Every city they work in, not just the first one on the profile.
    const theirCities = [p.city as string | null, ...((p.clinic_cities as string[] | null) ?? [])]
      .filter((c): c is string => Boolean(c))
      .map(normalizeCityName);

    return {
      id: p.id as string,
      name: (p.display_name as string) ?? "",
      // Same first treatment type as the haystack used, in the reader's language.
      domain: theirDomainIds.map((id) => domainDisplayNames.get(id)).find(Boolean) ?? "",
      city: (p.city as string) ?? "",
      rating: Number(p.average_rating) || 0,
      reviewCount: Number(p.total_reviews) || 0,
      price: Number(p.price) || 0,
      profilePhotoUrl: (p.profile_photo_url as string) ?? "",
      matchedOn,
      score: matchedOn.length,
      sameCity: homeCity !== "" && theirCities.includes(homeCity),
      sameArea:
        patientArea !== null &&
        (theirCities.some((c) => areaCities.has(c)) || p.area === patientArea.name),
    };
  });

  // Keyword hits first, then same city, then same area, then rating, then
  // review count. With no keywords at all every score is 0 and this degrades
  // to the same rating-ordered list the results screen already showed.
  return scored
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.sameCity) - Number(a.sameCity) ||
        Number(b.sameArea) - Number(a.sameArea) ||
        b.rating - a.rating ||
        b.reviewCount - a.reviewCount
    )
    .slice(0, limit)
    .map(({ score: _score, sameCity: _sameCity, sameArea: _sameArea, ...rest }) => rest);
}

/** What is kept — the results screen shows four (PRD §8.1: 3–4 matches). */
const SAVED_MATCH_COUNT = 4;

/**
 * Assistant keywords arrive from the browser — the URL or session storage —
 * so they are bounded before they reach the matcher or the database.
 */
function cleanKeywords(keywords: unknown): string[] {
  if (!Array.isArray(keywords)) return [];
  return [
    ...new Set(
      keywords
        .filter((k): k is string => typeof k === "string")
        .map((k) => k.trim().slice(0, 80))
        .filter(Boolean)
    ),
  ].slice(0, 40);
}

export interface RememberMatchesResult {
  /** False for a guest — the browser keeps the keywords until they sign up. */
  signedIn: boolean;
  saved: boolean;
  /** The saved matches as cards, so the caller can show them without a re-read. */
  matches: PractitionerCardData[];
}

/**
 * Keep a patient's assistant result — PRD §9.1, the "Matched" tab.
 *
 * Called when a signed-in patient finishes the assistant, and again right
 * after a guest who finished it signs up (their keywords wait in the browser
 * until then). Runs the same ranking the results screen shows and replaces the
 * patient's previous match. Saving is a convenience: any failure — including
 * the table not existing yet before its migration — leaves the caller where it
 * was, with nothing saved.
 */
export async function rememberMatches(keywords: string[]): Promise<RememberMatchesResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { signedIn: false, saved: false, matches: [] };

  // Only patients have a Matched tab.
  const { data: account } = await supabase.from("users").select("role").eq("id", user.id).single();
  if (account?.role !== "patient") return { signedIn: true, saved: false, matches: [] };

  const cleaned = cleanKeywords(keywords);
  const ranked = await matchPractitioners(cleaned, SAVED_MATCH_COUNT);
  const ids = ranked.map((m) => m.id);

  const { error } = await createAdminClient()
    .from("patient_matches")
    .upsert(
      {
        patient_id: user.id,
        practitioner_ids: ids,
        keywords: cleaned,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "patient_id" }
    );
  if (error) {
    console.error("[rememberMatches] saving failed:", error.message);
    return { signedIn: true, saved: false, matches: [] };
  }

  const locale = (await getLocale()) as Locale;
  return { signedIn: true, saved: true, matches: await practitionerCardsByIds(ids, locale) };
}

/**
 * The signed-in patient's saved matches, best first — the favorites page's
 * "Matched" tab and the home page's "recommended for you". Re-reads the
 * profiles each time, so a therapist unpublished since the match drops out.
 * Empty when there is no saved match (or no table yet).
 */
export async function fetchMyMatches(): Promise<PractitionerCardData[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await createAdminClient()
    .from("patient_matches")
    .select("practitioner_ids")
    .eq("patient_id", user.id)
    .maybeSingle();
  if (error || !data) return [];

  const ids = ((data.practitioner_ids as string[] | null) ?? []).filter(Boolean);
  return practitionerCardsByIds(ids, (await getLocale()) as Locale);
}

/**
 * Turn a free-text description into taxonomy keywords — P7.
 *
 * Runs on the server so the taxonomy stays the single source of truth for what
 * is matchable, and so this is the one place an AI provider gets wired in.
 */
export async function keywordsFromFreeText(text: string): Promise<string[]> {
  const admin = createAdminClient();
  const [{ data: domains }, { data: specialties }] = await Promise.all([
    admin.from("treatment_domains").select("name").eq("is_active", true),
    admin.from("specialties").select("name").eq("is_active", true),
  ]);

  const vocabulary = [
    ...(domains ?? []).map((d) => d.name as string),
    ...(specialties ?? []).map((s) => s.name as string),
  ];

  const normalized = text.trim();
  if (!normalized) return [];

  // A taxonomy term the patient named outright is the strongest possible
  // signal, so those are taken first.
  const direct = vocabulary.filter((term) => term && normalized.includes(term));
  if (direct.length > 0) return [...new Set(direct)];

  // Otherwise fall back to the everyday words people actually use, mapped onto
  // the terms the taxonomy uses.
  //
  // NOT user-visible copy and NOT translatable: the keys are matched against
  // what the patient typed, and the values are matched against taxonomy names
  // stored in the database. Both sides are Hebrew because the taxonomy is
  // Hebrew — running either through next-intl would silently break matching.
  // Supporting free text in another language means adding that language's
  // keys here (additive), not replacing these.
  const SYNONYMS: Record<string, string[]> = {
    כאב: ["פיזיותרפיה", "עיסוי", "רפלקסולוגיה"],
    גב: ["פיזיותרפיה", "כירופרקטיקה"],
    צוואר: ["פיזיותרפיה", "עיסוי"],
    לחץ: ["מיינדפולנס", "רייקי"],
    מתח: ["מיינדפולנס", "עיסוי"],
    חרדה: ["פסיכותרפיה", "מיינדפולנס"],
    שינה: ["רפלקסולוגיה", "רייקי"],
    זוגיות: ["זוגי"],
    הריון: ["לידה"],
    לידה: ["לידה"],
    תזונה: ["תזונה"],
    כושר: ["אימון", "פילאטיס"],
    יוגה: ["יוגה"],
    הרפיה: ["עיסוי", "רייקי"],
  };

  const hits = new Set<string>();
  for (const [word, terms] of Object.entries(SYNONYMS)) {
    if (normalized.includes(word)) for (const term of terms) hits.add(term);
  }
  return [...hits];
}
