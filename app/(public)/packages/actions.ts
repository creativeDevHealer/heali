"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { packageGiftEmail } from "@/lib/email/package-templates";
import { localeForEmail } from "@/lib/email/locale";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedNameMap,
  localisedPackage,
  localisedSnapshotName,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { parseScope, type ScopeOptionGroup } from "./constants";
import { checkRateLimit } from "@/lib/rate-limit";
import { getLocale, getTranslations } from "next-intl/server";

interface ActionResult {
  success: boolean;
  error?: string;
}

/**
 * The package's specialty limit, copied onto a purchase or gift — admin
 * requirements 2026-09. Only included when the catalogue row carries the
 * column, so a write can't fail on a database the migration hasn't reached.
 */
function specialtySnapshot(pkg: Record<string, unknown>): { specialty_ids?: string[] } {
  return Array.isArray(pkg.specialty_ids) ? { specialty_ids: pkg.specialty_ids as string[] } : {};
}

type ScopeSnapshot = { domain_ids: string[]; specialty_ids?: string[] };

/**
 * What a purchase or gift can be redeemed for. A regular package copies its
 * own limits. A "customer chooses" package (client, 2026-09-14 — the Starter
 * package) takes the field picked at checkout, checked here against the live
 * taxonomy so a forged value can't name something that doesn't exist.
 */
async function scopeSnapshot(
  pkg: Record<string, unknown>,
  choice: string | undefined
): Promise<ScopeSnapshot | "required" | "invalid"> {
  if (!pkg.buyer_chooses_scope) {
    return { domain_ids: (pkg.domain_ids as string[]) ?? [], ...specialtySnapshot(pkg) };
  }
  if (!choice) return "required";
  const parsed = parseScope(choice);
  if (!parsed) return "invalid";
  // Heali All — open to every therapist, like the catalogue's own Heali All.
  if (parsed.kind === "all") return { domain_ids: [], specialty_ids: [] };

  const admin = createAdminClient();
  if (parsed.kind === "domain") {
    const { data } = await admin
      .from("treatment_domains")
      .select("id")
      .eq("id", parsed.id)
      .eq("is_active", true)
      .maybeSingle();
    return data ? { domain_ids: [parsed.id], specialty_ids: [] } : "invalid";
  }
  const { data } = await admin
    .from("specialties")
    .select("id, domain_id")
    .eq("id", parsed.id)
    .eq("is_active", true)
    .maybeSingle();
  return data
    ? { domain_ids: data.domain_id ? [data.domain_id as string] : [], specialty_ids: [parsed.id] }
    : "invalid";
}

/**
 * A package is sold with exactly the sessions the admin set on it — there is
 * no minimum and the buyer doesn't pick a number (client, 2026-09-14).
 */
function sessionsOf(pkg: Record<string, unknown>): number | null {
  const sessions = Number(pkg.num_treatments);
  return Number.isInteger(sessions) && sessions > 0 ? sessions : null;
}

export interface PackageCard {
  id: string;
  name: string;
  description: string;
  numTreatments: number;
  pricePerTreatment: number;
  gradientTheme: string;
  domainIds: string[];
  domainNames: string[];
  /** P64 — the open package has no treatment-type restriction. */
  isOpen: boolean;
  /** The buyer picks the field at checkout (the Starter package). */
  buyerChoosesScope: boolean;
}

export interface OwnedPackage {
  id: string;
  packageName: string;
  totalSessions: number;
  remainingSessions: number;
  pricePerSession: number;
  domainIds: string[];
  domainNames: string[];
  specialtyNames: string[];
  isOpen: boolean;
  source: string;
  createdAt: string;
}

/** P60 — every package the admin defined, with its treatment types resolved. */
export async function fetchPackageCatalogue(): Promise<PackageCard[]> {
  const locale = (await getLocale()) as Locale;
  const admin = createAdminClient();
  const [{ data: packages }, { data: domains }] = await Promise.all([
    admin.from("treatment_packages").select("*").order("created_at", { ascending: false }),
    admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS),
  ]);

  const names = localisedNameMap(domains, locale);

  return (packages ?? []).map((p: Record<string, unknown>) => {
    const domainIds = (p.domain_ids as string[]) ?? [];
    const specialtyIds = (p.specialty_ids as string[] | undefined) ?? [];
    const buyerChoosesScope = Boolean(p.buyer_chooses_scope);
    const display = localisedPackage(
      {
        name: p.name as string,
        name_en: p.name_en as string | null,
        description: p.description as string | null,
        description_en: p.description_en as string | null,
      },
      locale
    );
    return {
      id: p.id as string,
      name: display.name,
      description: display.description,
      numTreatments: Number(p.num_treatments) || 0,
      pricePerTreatment: Number(p.price_per_treatment) || 0,
      gradientTheme: (p.gradient_theme as string) ?? "teal",
      domainIds,
      domainNames: domainIds.map((id) => names.get(id) ?? "").filter(Boolean),
      isOpen: !buyerChoosesScope && domainIds.length === 0 && specialtyIds.length === 0,
      buyerChoosesScope,
    };
  });
}

/**
 * The fields a "customer chooses" package can be bought for: every active
 * treatment type with its specialties. Heali All is added by the dialog.
 */
export async function fetchPackageScopeOptions(): Promise<ScopeOptionGroup[]> {
  const locale = (await getLocale()) as Locale;
  const admin = createAdminClient();
  const [{ data: domains }, { data: specialties }] = await Promise.all([
    admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).eq("is_active", true).order("name"),
    admin
      .from("specialties")
      .select("id, name, name_en, domain_id")
      .eq("is_active", true)
      .order("name"),
  ]);

  return (domains ?? []).map((d) => ({
    domainId: d.id as string,
    domainName: localisedName(d, locale),
    specialties: (specialties ?? [])
      .filter((s) => s.domain_id === d.id)
      .map((s) => ({ id: s.id as string, name: localisedName(s, locale) })),
  }));
}

/** P60 — "my packages", with what's left in each. */
export async function fetchMyPackages(): Promise<OwnedPackage[]> {
  const locale = (await getLocale()) as Locale;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const admin = createAdminClient();
  const [{ data: owned }, { data: domains }, { data: specialties }, { data: catalogue }] =
    await Promise.all([
      admin
        .from("patient_packages")
        .select("*")
        .eq("patient_id", user.id)
        .order("created_at", { ascending: false }),
      admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS),
      admin.from("specialties").select("id, name, name_en"),
      // The catalogue supplies the English name for packages that have not been
      // renamed since purchase; see localisedSnapshotName.
      admin.from("treatment_packages").select("id, name, name_en"),
    ]);

  const names = localisedNameMap(domains, locale);
  const specialtyNames = localisedNameMap(specialties, locale);
  const catalogueById = new Map((catalogue ?? []).map((c) => [c.id as string, c]));

  return (owned ?? []).map((p: Record<string, unknown>) => {
    const domainIds = (p.domain_ids as string[]) ?? [];
    const specialtyIds = (p.specialty_ids as string[] | undefined) ?? [];
    return {
      id: p.id as string,
      packageName: localisedSnapshotName(
        p.package_name as string,
        catalogueById.get(p.package_id as string),
        locale
      ),
      totalSessions: Number(p.total_sessions) || 0,
      remainingSessions: Number(p.remaining_sessions) || 0,
      pricePerSession: Number(p.price_per_session) || 0,
      domainIds,
      domainNames: domainIds.map((id) => names.get(id) ?? "").filter(Boolean),
      specialtyNames: specialtyIds.map((id) => specialtyNames.get(id) ?? "").filter(Boolean),
      isOpen: domainIds.length === 0 && specialtyIds.length === 0,
      source: p.source as string,
      createdAt: p.created_at as string,
    };
  });
}

/**
 * P62 — buy a package for yourself.
 *
 * The catalogue row supplies the price, the number of sessions and what the
 * package can be redeemed for (or, for a "customer chooses" package, the field
 * picked at checkout). Copying them onto the purchase means a later catalogue
 * edit can't change what this patient holds (P60.1).
 *
 * Payment is not charged here — CardCom is not wired for patient purchases yet,
 * so the package is granted and the charge is the outstanding integration.
 */
export async function purchasePackage(
  packageId: string,
  scope?: string
): Promise<ActionResult & { patientPackageId?: string }> {
  const t = await getTranslations("actionErrors");
  const tPackages = await getTranslations("packages");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("signInToPurchasePackage") };

  const admin = createAdminClient();
  // `*` so optional columns are read once their migrations have run, without
  // naming a column that might not exist yet.
  const { data: pkg } = await admin
    .from("treatment_packages")
    .select("*")
    .eq("id", packageId)
    .maybeSingle();
  if (!pkg) return { success: false, error: t("packageNotFound") };

  const sessions = sessionsOf(pkg);
  if (!sessions) return { success: false, error: t("packagePurchaseFailed") };

  const limits = await scopeSnapshot(pkg, scope);
  if (limits === "required") return { success: false, error: tPackages("scopeRequired") };
  if (limits === "invalid") return { success: false, error: tPackages("scopeInvalid") };

  const { data: created, error } = await admin
    .from("patient_packages")
    .insert({
      patient_id: user.id,
      package_id: pkg.id,
      package_name: pkg.name,
      ...limits,
      total_sessions: sessions,
      remaining_sessions: sessions,
      price_per_session: Number(pkg.price_per_treatment),
      source: "self",
    })
    .select("id")
    .single();

  if (error || !created) {
    console.error("[purchasePackage] insert failed:", error);
    return { success: false, error: t("packagePurchaseFailed") };
  }

  return { success: true, patientPackageId: created.id as string };
}

export interface GiftPackageInput {
  packageId: string;
  /** The field picked at checkout — "customer chooses" packages only. */
  scope?: string;
  recipientName: string;
  deliveryMethod: "email" | "sms";
  recipientContact: string;
  sendOn: string | null;
  personalMessage: string;
  /** Guest gifts only — who the gift is from, since there is no account. */
  buyerName?: string;
  buyerEmail?: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * P63 — buy a package as a gift.
 *
 * Nothing lands in anyone's wallet at this point: the gift is a claim token,
 * and the package only materialises when the recipient claims it. That keeps a
 * gift to someone with no Heali account from creating a dangling record.
 *
 * No account is required (client request, 2026-09): a signed-out buyer gives
 * their name and email instead. Only the recipient ever needs an account, and
 * only when they come to use the sessions.
 */
export async function giftPackage(input: GiftPackageInput): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const tPackages = await getTranslations("packages");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const buyerName = input.buyerName?.trim() ?? "";
  const buyerEmail = input.buyerEmail?.trim() ?? "";
  if (!user) {
    // A signed-out request can mail any address, so it is throttled per IP.
    const rl = await checkRateLimit({ bucket: "guest-gift", max: 3, windowSeconds: 600 });
    if (!rl.success) {
      return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
    }
    if (!buyerName) return { success: false, error: t("buyerNameRequired") };
    if (!EMAIL_PATTERN.test(buyerEmail)) return { success: false, error: t("invalidEmailAddress") };
  }

  const recipientName = input.recipientName.trim();
  const contact = input.recipientContact.trim();
  if (!recipientName) return { success: false, error: t("recipientNameRequired") };
  if (!contact) return { success: false, error: t("deliveryDetailsRequired") };
  if (input.deliveryMethod === "email" && !EMAIL_PATTERN.test(contact)) {
    return { success: false, error: t("invalidEmailAddress") };
  }
  if (input.deliveryMethod === "sms" && !/^0\d{8,9}$/.test(contact.replace(/[-\s]/g, ""))) {
    return { success: false, error: t("invalidPhoneNumber") };
  }
  if (input.personalMessage.length > 200) {
    return { success: false, error: t("personalMessageTooLong") };
  }
  if (input.sendOn && input.sendOn < new Date().toISOString().slice(0, 10)) {
    return { success: false, error: t("sendDateInPast") };
  }

  const admin = createAdminClient();
  const { data: pkg } = await admin
    .from("treatment_packages")
    .select("*")
    .eq("id", input.packageId)
    .maybeSingle();
  if (!pkg) return { success: false, error: t("packageNotFound") };

  const sessions = sessionsOf(pkg);
  if (!sessions) return { success: false, error: t("giftSendFailed") };

  const limits = await scopeSnapshot(pkg, input.scope);
  if (limits === "required") return { success: false, error: tPackages("scopeRequired") };
  if (limits === "invalid") return { success: false, error: tPackages("scopeInvalid") };

  const { data: gift, error } = await admin
    .from("package_gifts")
    .insert({
      buyer_id: user?.id ?? null,
      buyer_name: user ? null : buyerName,
      buyer_email: user ? null : buyerEmail,
      package_id: pkg.id,
      package_name: pkg.name,
      ...limits,
      sessions,
      price_per_session: Number(pkg.price_per_treatment),
      recipient_name: recipientName,
      delivery_method: input.deliveryMethod,
      recipient_contact: contact,
      send_on: input.sendOn,
      sent_at: input.sendOn ? null : new Date().toISOString(),
      personal_message: input.personalMessage.trim() || null,
    })
    .select("id, claim_token")
    .single();

  if (error || !gift) {
    console.error("[giftPackage] insert failed:", error);
    return { success: false, error: t("giftSendFailed") };
  }

  // A scheduled gift stays silent until its date; the daily job mails it.
  if (!input.sendOn) {
    const { data: buyer } = user
      ? await admin.from("users").select("full_name").eq("id", user.id).maybeSingle()
      : { data: { full_name: buyerName } };

    const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    // The recipient may have no Heali account at all, which correctly falls
    // back to Hebrew; an SMS gift has no address to look up in the first place.
    const recipientLocale =
      input.deliveryMethod === "email" ? await localeForEmail(contact) : "he";
    const template = packageGiftEmail({
      recipientName,
      buyerName: (buyer?.full_name as string) ?? "",
      // The stored `package_name` above is the Hebrew snapshot the gift is
      // recorded under; what the recipient reads follows their own language.
      packageName: localisedPackage(pkg, recipientLocale).name,
      sessions,
      personalMessage: input.personalMessage.trim(),
      claimLink: `${base}/gift/${gift.claim_token as string}`,
      locale: recipientLocale,
    });

    if (input.deliveryMethod === "email") {
      await sendEmail({ to: contact, subject: template.subject, html: template.html });
    } else {
      // No SMS provider is configured; the send is recorded so the gift is not
      // lost, and delivery switches on with the provider.
      console.warn("[giftPackage] SMS delivery not configured — gift recorded:", gift.id);
    }
  }

  return { success: true };
}
