"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedName,
  localisedNameMap,
  localisedPackage,
  localisedSnapshotName,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import {
  MAX_PACKAGE_SESSIONS,
  isValidSessionCount,
  minSessionsOf,
  type ScopeOptionGroup,
} from "./constants";
import { scopeSnapshot } from "@/lib/packages/scope";
import { checkRateLimit } from "@/lib/rate-limit";
import { getLocale, getTranslations } from "next-intl/server";
import { isCardcomEnabled } from "@/lib/payments/cardcom";
import { startPackageCheckout } from "@/lib/payments/package-payments";
import {
  fulfilGiftPurchase,
  fulfilPackagePurchase,
  purchaseAmount,
  type ValidatedGift,
  type ValidatedPurchase,
} from "@/lib/packages/fulfil";

interface ActionResult {
  success: boolean;
  error?: string;
}

/**
 * How many sessions this purchase is for — client notes 2026-09-28 §2: the
 * buyer chooses, from the admin's minimum up. (This reverses 2026-09-14's "a
 * package is sold with exactly the sessions the admin set"; the 09-28 notes
 * are newer.) Checked here, never trusted from the dialog. An older client that
 * sends no count buys the minimum.
 */
function chosenSessions(pkg: Record<string, unknown>, requested: number | undefined): number | null {
  const min = minSessionsOf(pkg);
  const count = requested ?? min;
  return isValidSessionCount(count, min) ? count : null;
}

/** The counts a buyer may choose, for the error that names them. */
function sessionRange(pkg: Record<string, unknown>): { min: number; max: number } {
  const min = minSessionsOf(pkg);
  return { min, max: Math.max(min, MAX_PACKAGE_SESSIONS) };
}

export interface PackageCard {
  id: string;
  name: string;
  description: string;
  /**
   * The package's headline size — the minimum since 2026-09-28, which is what
   * the cards elsewhere (the homepage teaser) show.
   */
  numTreatments: number;
  /** The fewest sessions the buyer may choose (client notes 2026-09-28 §2). */
  minSessions: number;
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
  /** Cancelled and refunded (Terms §9) — shown, but no longer usable. */
  canceled: boolean;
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
      numTreatments: minSessionsOf(p),
      minSessions: minSessionsOf(p),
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
      canceled: Boolean(p.canceled_at),
    };
  });
}

/**
 * P62 — buy a package for yourself.
 *
 * The catalogue row supplies the price, the minimum and what the package can
 * be redeemed for (or, for a "customer chooses" package, the field picked at
 * checkout); the buyer supplies how many sessions, from that minimum up
 * (client notes 2026-09-28 §2). Copying them onto the purchase means a later
 * catalogue edit can't change what this patient holds (P60.1).
 *
 * With CardCom on, this returns the payment page and the package is added only
 * once CardCom confirms the charge; with it off, the package is granted at once.
 */
export async function purchasePackage(
  packageId: string,
  scope?: string,
  /** How many sessions — at least the package's minimum. */
  sessionCount?: number
): Promise<ActionResult & { patientPackageId?: string; redirectUrl?: string }> {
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

  const sessions = chosenSessions(pkg, sessionCount);
  if (!sessions) {
    const tPlus = await getTranslations("packagesPlus");
    return { success: false, error: tPlus("invalidSessionCount", sessionRange(pkg)) };
  }

  const limits = await scopeSnapshot(pkg, scope);
  if (limits === "required") return { success: false, error: tPackages("scopeRequired") };
  if (limits === "invalid") return { success: false, error: tPackages("scopeInvalid") };

  const { data: buyer } = await admin
    .from("users")
    .select("full_name, email")
    .eq("id", user.id)
    .maybeSingle();
  const purchase: ValidatedPurchase = {
    buyerId: user.id,
    buyerEmail: (buyer?.email as string | undefined) ?? user.email ?? null,
    buyerFullName:
      (buyer?.full_name as string | undefined) ??
      (user.user_metadata?.full_name as string | undefined) ??
      null,
    pkg,
    limits,
    sessions,
  };

  // Client notes 2026-09-17 — with CardCom on, the package is created only once
  // the charge is confirmed (lib/payments/package-payments.ts).
  if (isCardcomEnabled()) {
    const checkout = await startPackageCheckout({
      checkout: { kind: "self", payload: purchase },
      amount: purchaseAmount(pkg, sessions),
      productName: `${pkg.name as string} · ${sessions}`,
      customer: { fullName: purchase.buyerFullName ?? "", email: purchase.buyerEmail ?? "" },
    });
    if ("error" in checkout) return { success: false, error: t("packagePurchaseFailed") };
    return { success: true, redirectUrl: checkout.url };
  }

  const createdId = await fulfilPackagePurchase(purchase);
  if (!createdId) return { success: false, error: t("packagePurchaseFailed") };
  return { success: true, patientPackageId: createdId };
}

export interface GiftPackageInput {
  packageId: string;
  /** The field picked at checkout — "customer chooses" packages only. */
  scope?: string;
  /** How many sessions — at least the package's minimum (2026-09-28 §2). */
  sessions?: number;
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
export async function giftPackage(
  input: GiftPackageInput
): Promise<ActionResult & { redirectUrl?: string }> {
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

  const sessions = chosenSessions(pkg, input.sessions);
  if (!sessions) {
    const tPlus = await getTranslations("packagesPlus");
    return { success: false, error: tPlus("invalidSessionCount", sessionRange(pkg)) };
  }

  const limits = await scopeSnapshot(pkg, input.scope);
  if (limits === "required") return { success: false, error: tPackages("scopeRequired") };
  if (limits === "invalid") return { success: false, error: tPackages("scopeInvalid") };

  const { data: buyer } = user
    ? await admin.from("users").select("full_name, email").eq("id", user.id).maybeSingle()
    : { data: null };
  const gift: ValidatedGift = {
    buyerId: user?.id ?? null,
    guestName: user ? null : buyerName,
    guestEmail: user ? null : buyerEmail,
    buyerEmail: user ? ((buyer?.email as string | undefined) ?? user.email ?? null) : buyerEmail,
    buyerFullName: user
      ? ((buyer?.full_name as string | undefined) ??
        (user.user_metadata?.full_name as string | undefined) ??
        null)
      : buyerName,
    pkg,
    limits,
    sessions,
    recipientName,
    deliveryMethod: input.deliveryMethod,
    recipientContact: contact,
    sendOn: input.sendOn,
    personalMessage: input.personalMessage.trim(),
  };

  // Client notes 2026-09-17 — with CardCom on, nothing is recorded or sent
  // until the charge is confirmed (lib/payments/package-payments.ts).
  if (isCardcomEnabled()) {
    const checkout = await startPackageCheckout({
      checkout: { kind: "gift", payload: gift },
      amount: purchaseAmount(pkg, sessions),
      productName: `${pkg.name as string} · ${sessions}`,
      customer: { fullName: gift.buyerFullName ?? "", email: gift.buyerEmail ?? "" },
    });
    if ("error" in checkout) return { success: false, error: t("giftSendFailed") };
    return { success: true, redirectUrl: checkout.url };
  }

  const giftId = await fulfilGiftPurchase(gift);
  if (!giftId) return { success: false, error: t("giftSendFailed") };
  return { success: true };
}
