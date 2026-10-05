"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedNameMap,
  localisedSnapshotName,
} from "@/lib/taxonomy/localised";
import { checkRateLimit } from "@/lib/rate-limit";
import { confirmedEmailOf, fetchSharedPackages } from "@/lib/packages/family";
import {
  checkCancellation,
  type CancellationBlock,
  type CancellationTarget,
} from "@/lib/packages/cancellation";
import { MAX_FAMILY_MEMBERS, conversionOutcome } from "@/lib/packages/rules";
import { scopeSnapshot } from "@/lib/packages/scope";
import { packageOrderNumber } from "@/lib/packages/order-number";
import {
  notifyAdminsOfCancellationRequest,
  notifyFamilyMemberAdded,
} from "@/lib/packages/notify";

/**
 * The packages half of the wallet, 2026-10:
 *
 *   - conversion (client notes 2026-09-28 §3) — the sessions left in a package
 *     turned into another catalogue package at equal value;
 *   - family members (Terms §8.5, Privacy §2.2 and §17) — the holder shares a
 *     package by name and email, and sees who used which session;
 *   - cancellation and refund (Terms §8.6, §9) — asked for here within 14 days
 *     of the purchase, decided by an admin.
 *
 * patient_packages and the tables beside it are service-role only, so every
 * read and write goes through the admin client, scoped to the signed-in
 * account by the checks below.
 */

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface WalletPackageMember {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

/** One session drawn from a package — who used it and what became of it. */
export interface WalletPackageUsage {
  bookingId: string;
  scheduledDate: string;
  scheduledTime: string;
  /** Null when the holder booked it themselves; the member's name otherwise. */
  usedBy: string | null;
  status: string;
  /** Terms §10.2 — cancelled inside 24 hours, so the session was still used. */
  lateCanceled: boolean;
}

export interface WalletOwnedPackage {
  id: string;
  packageName: string;
  /** The catalogue row it was bought from; null once that row is deleted. */
  catalogueId: string | null;
  remainingSessions: number;
  totalSessions: number;
  pricePerSession: number;
  scopeLabel: string;
  /** "self" | "gift" | "conversion" | … */
  source: string;
  /** The order number quoted in the confirmation email (client notes 2026-10-04). */
  orderNumber: string;
  createdAt: string;
  canceled: boolean;
  /** This package's sessions were converted into that one. */
  convertedToName: string | null;
  /** This package came from converting that one. */
  convertedFromName: string | null;
  pendingCancellation: boolean;
  members: WalletPackageMember[];
  usage: WalletPackageUsage[];
}

/** A package a family member shared with this account (Terms §8.5). */
export interface WalletSharedPackage {
  id: string;
  packageName: string;
  remainingSessions: number;
  totalSessions: number;
  holderName: string;
  scopeLabel: string;
}

/** A gift this account bought — the buyer may cancel it too (Terms §8.6). */
export interface WalletSentGift {
  id: string;
  packageName: string;
  recipientName: string;
  sessions: number;
  createdAt: string;
  claimed: boolean;
  canceled: boolean;
  pendingCancellation: boolean;
}

export interface WalletPackagesData {
  owned: WalletOwnedPackage[];
  shared: WalletSharedPackage[];
  sentGifts: WalletSentGift[];
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Every read below that can come back empty for want of the migration. */
const NONE = { data: [] as Record<string, unknown>[] };

export async function fetchWalletPackages(): Promise<WalletPackagesData> {
  const empty: WalletPackagesData = { owned: [], shared: [], sentGifts: [] };
  const locale = (await getLocale()) as Locale;
  const tPackages = await getTranslations("packages");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return empty;

  const admin = createAdminClient();
  const [
    { data: ownedRows },
    { data: catalogue },
    { data: domains },
    { data: specialties },
    { data: conversions },
    { data: giftRows },
    shared,
  ] = await Promise.all([
    admin
      .from("patient_packages")
      .select("*")
      .eq("patient_id", user.id)
      .order("created_at", { ascending: false }),
    admin.from("treatment_packages").select("id, name, name_en"),
    admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS),
    admin.from("specialties").select("id, name, name_en"),
    admin.from("package_conversions").select("*").eq("patient_id", user.id),
    admin
      .from("package_gifts")
      .select("*")
      .eq("buyer_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20),
    fetchSharedPackages(user),
  ]);

  const owned = (ownedRows ?? []) as Record<string, unknown>[];
  const gifts = (giftRows ?? []) as Record<string, unknown>[];
  const ownIds = owned.map((p) => p.id as string);
  const giftIds = gifts.map((g) => g.id as string);
  const claimedIds = gifts.map((g) => g.patient_package_id as string | null).filter(Boolean) as string[];

  const [
    { data: members },
    { data: bookings },
    { data: pendingByPackage },
    { data: pendingByGift },
    { data: claimedPackages },
  ] = await Promise.all([
    ownIds.length
      ? admin
          .from("package_family_members")
          .select("*")
          .in("patient_package_id", ownIds)
          .is("revoked_at", null)
          .order("created_at", { ascending: true })
      : NONE,
    // `*` so `late_canceled_at` is read once its migration has run.
    ownIds.length
      ? admin
          .from("bookings")
          .select("*")
          .in("patient_package_id", ownIds)
          .order("scheduled_date", { ascending: false })
      : NONE,
    ownIds.length
      ? admin
          .from("package_cancellation_requests")
          .select("patient_package_id")
          .eq("status", "pending")
          .in("patient_package_id", ownIds)
      : NONE,
    giftIds.length
      ? admin
          .from("package_cancellation_requests")
          .select("package_gift_id")
          .eq("status", "pending")
          .in("package_gift_id", giftIds)
      : NONE,
    claimedIds.length ? admin.from("patient_packages").select("*").in("id", claimedIds) : NONE,
  ]);

  const catalogueById = new Map((catalogue ?? []).map((c) => [c.id as string, c]));
  const domainNames = localisedNameMap(domains, locale);
  const specialtyNames = localisedNameMap(specialties, locale);
  const nameOf = (p: Record<string, unknown>) =>
    localisedSnapshotName(
      p.package_name as string,
      catalogueById.get(p.package_id as string),
      locale
    );
  const scopeOf = (p: Record<string, unknown>) => {
    const domainIds = (p.domain_ids as string[]) ?? [];
    const specialtyIds = (p.specialty_ids as string[] | undefined) ?? [];
    if (domainIds.length === 0 && specialtyIds.length === 0) return tPackages("allTreatments");
    // Specialties are the narrower limit, so they name the package when set.
    const names =
      specialtyIds.length > 0
        ? specialtyIds.map((id) => specialtyNames.get(id))
        : domainIds.map((id) => domainNames.get(id));
    return names.filter(Boolean).join(", ") || "—";
  };

  const ownNameById = new Map(owned.map((p) => [p.id as string, nameOf(p)]));
  const convertedTo = new Map<string, string>();
  const convertedFrom = new Map<string, string>();
  for (const c of (conversions ?? []) as Record<string, unknown>[]) {
    const from = c.from_package_id as string | null;
    const to = c.to_package_id as string | null;
    if (from && to) {
      convertedTo.set(from, ownNameById.get(to) ?? "");
      convertedFrom.set(to, ownNameById.get(from) ?? "");
    }
  }

  // Names of the family members who booked from the holder's packages.
  const memberPatientIds = [
    ...new Set(
      ((bookings ?? []) as Record<string, unknown>[])
        .map((b) => b.patient_id as string)
        .filter((id) => id !== user.id)
    ),
  ];
  const { data: memberUsers } = memberPatientIds.length
    ? await admin.from("users").select("id, full_name").in("id", memberPatientIds)
    : { data: [] as { id: string; full_name: string }[] };
  const memberName = new Map((memberUsers ?? []).map((u) => [u.id as string, (u.full_name as string) ?? ""]));

  const pendingPackages = new Set(
    ((pendingByPackage ?? []) as Record<string, unknown>[]).map((r) => r.patient_package_id as string)
  );
  const pendingGifts = new Set(
    ((pendingByGift ?? []) as Record<string, unknown>[]).map((r) => r.package_gift_id as string)
  );
  const claimedById = new Map(
    ((claimedPackages ?? []) as Record<string, unknown>[]).map((p) => [p.id as string, p])
  );

  return {
    owned: owned.map((p) => {
      const id = p.id as string;
      return {
        id,
        packageName: ownNameById.get(id) ?? "",
        catalogueId: (p.package_id as string | null) ?? null,
        remainingSessions: Number(p.remaining_sessions) || 0,
        totalSessions: Number(p.total_sessions) || 0,
        pricePerSession: Number(p.price_per_session) || 0,
        scopeLabel: scopeOf(p),
        source: (p.source as string) ?? "",
        orderNumber: packageOrderNumber({ id, order_number: p.order_number }),
        createdAt: p.created_at as string,
        canceled: Boolean(p.canceled_at),
        convertedToName: convertedTo.get(id) ?? null,
        convertedFromName: convertedFrom.get(id) ?? null,
        pendingCancellation: pendingPackages.has(id),
        members: ((members ?? []) as Record<string, unknown>[])
          .filter((m) => m.patient_package_id === id)
          .map((m) => ({
            id: m.id as string,
            name: (m.member_name as string) ?? "",
            email: (m.member_email as string) ?? "",
            createdAt: m.created_at as string,
          })),
        usage: ((bookings ?? []) as Record<string, unknown>[])
          .filter((b) => b.patient_package_id === id)
          .map((b) => ({
            bookingId: b.id as string,
            scheduledDate: (b.scheduled_date as string) ?? "",
            scheduledTime: ((b.scheduled_time as string) ?? "").slice(0, 5),
            usedBy: b.patient_id === user.id ? null : memberName.get(b.patient_id as string) ?? "",
            status: (b.status as string) ?? "",
            lateCanceled: Boolean(b.late_canceled_at),
          })),
      };
    }),
    shared: shared.map((s) => ({
      id: s.pkg.id as string,
      packageName: nameOf(s.pkg),
      remainingSessions: Number(s.pkg.remaining_sessions) || 0,
      totalSessions: Number(s.pkg.total_sessions) || 0,
      holderName: s.holderName,
      scopeLabel: scopeOf(s.pkg),
    })),
    sentGifts: gifts.map((g) => {
      const claimedPackage = claimedById.get(g.patient_package_id as string);
      return {
        id: g.id as string,
        packageName: nameOf(g),
        recipientName: (g.recipient_name as string) ?? "",
        sessions: Number(g.sessions) || 0,
        createdAt: g.created_at as string,
        claimed: Boolean(g.claimed_at),
        canceled: Boolean(g.canceled_at) || Boolean(claimedPackage?.canceled_at),
        pendingCancellation:
          pendingGifts.has(g.id as string) ||
          pendingPackages.has((g.patient_package_id as string) ?? ""),
      };
    }),
  };
}

// ── Conversion — client notes 2026-09-28 §3 ───────────────────────────────

/**
 * Turn what is left in a package into another catalogue package, value for
 * value: value = remaining × the old price per session, sessions = floor(value
 * / the target's price), and the remainder goes to the wallet as credit (the
 * same `credits` rows a cancellation refund makes).
 *
 * The old row drops to 0 and stays for history; the new one is a
 * patient_packages row with source "conversion" that snapshots the target's
 * scope — or, for a "customer chooses" target, the field picked here, exactly
 * as checkout does. Family members the holder authorised move with it.
 *
 * The old balance is claimed with a conditional update on the balance that was
 * read, so a double submit (or a booking landing at the same moment) converts
 * nothing twice: the loser finds the balance changed and stops.
 */
export async function convertPackage(
  patientPackageId: string,
  targetPackageId: string,
  scope?: string
): Promise<ActionResult & { sessions?: number; credit?: number }> {
  const t = await getTranslations("packagesPlus");
  const tErrors = await getTranslations("actionErrors");
  const tPackages = await getTranslations("packages");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: tErrors("notSignedIn") };

  const rl = await checkRateLimit({
    bucket: "package-convert",
    max: 5,
    windowSeconds: 60,
    identifier: user.id,
  });
  if (!rl.success) {
    return { success: false, error: tErrors("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const admin = createAdminClient();
  const [{ data: pkg }, { data: target }] = await Promise.all([
    admin.from("patient_packages").select("*").eq("id", patientPackageId).maybeSingle(),
    admin.from("treatment_packages").select("*").eq("id", targetPackageId).maybeSingle(),
  ]);

  if (!pkg || pkg.patient_id !== user.id || pkg.canceled_at) {
    return { success: false, error: tErrors("packageNotFound") };
  }
  const remaining = Number(pkg.remaining_sessions) || 0;
  if (remaining <= 0) return { success: false, error: t("convertNoSessions") };
  if (!target || target.id === pkg.package_id) {
    return { success: false, error: t("convertInvalidTarget") };
  }

  // A cancellation waiting for the team is about this exact balance.
  const { data: pending } = await admin
    .from("package_cancellation_requests")
    .select("id")
    .eq("status", "pending")
    .eq("patient_package_id", pkg.id as string)
    .limit(1);
  if (pending && pending.length > 0) return { success: false, error: t("convertPendingCancellation") };

  const limits = await scopeSnapshot(target, scope);
  if (limits === "required") return { success: false, error: tPackages("scopeRequired") };
  if (limits === "invalid") return { success: false, error: tPackages("scopeInvalid") };

  const outcome = conversionOutcome(
    remaining,
    Number(pkg.price_per_session),
    Number(target.price_per_treatment)
  );
  if (outcome.sessions < 1) return { success: false, error: t("convertNotEnoughValue") };

  // Claim the balance first — conditional on the value just read.
  const { data: claimed } = await admin
    .from("patient_packages")
    .update({ remaining_sessions: 0 })
    .eq("id", pkg.id as string)
    .eq("remaining_sessions", remaining)
    .select("id");
  if (!claimed || claimed.length === 0) return { success: false, error: t("convertChanged") };

  const { data: created, error: createError } = await admin
    .from("patient_packages")
    .insert({
      patient_id: user.id,
      package_id: target.id,
      package_name: target.name,
      ...limits,
      total_sessions: outcome.sessions,
      remaining_sessions: outcome.sessions,
      price_per_session: Number(target.price_per_treatment),
      source: "conversion",
    })
    .select("id")
    .single();

  if (createError || !created) {
    console.error("[convertPackage] new package insert failed:", createError);
    // Hand the balance back so nothing is lost.
    await admin
      .from("patient_packages")
      .update({ remaining_sessions: remaining })
      .eq("id", pkg.id as string)
      .eq("remaining_sessions", 0);
    return { success: false, error: t("convertFailed") };
  }

  let creditId: string | null = null;
  if (outcome.credit > 0) {
    const { data: credit, error: creditError } = await admin
      .from("credits")
      .insert({
        patient_id: user.id,
        amount: outcome.credit.toFixed(2),
        status: "active",
        source_booking_id: null,
      })
      .select("id")
      .single();
    // The sessions are converted either way; a lost credit is logged with the
    // amount so the team can grant it by hand.
    if (creditError || !credit) {
      console.error("[convertPackage] leftover credit insert failed:", creditError, {
        patientId: user.id,
        amount: outcome.credit,
      });
    } else {
      creditId = credit.id as string;
    }
  }

  const { error: recordError } = await admin.from("package_conversions").insert({
    patient_id: user.id,
    from_package_id: pkg.id,
    to_package_id: created.id,
    sessions_from: remaining,
    value: outcome.value,
    sessions_to: outcome.sessions,
    credit_amount: outcome.credit,
    credit_id: creditId,
  });
  if (recordError) console.error("[convertPackage] conversion record failed:", recordError);

  // The holder authorised these people for this package; the package lives on
  // in the new row, so the authorisation does too.
  const { error: moveError } = await admin
    .from("package_family_members")
    .update({ patient_package_id: created.id })
    .eq("patient_package_id", pkg.id as string)
    .is("revoked_at", null);
  if (moveError) console.error("[convertPackage] family members move failed:", moveError);

  return { success: true, sessions: outcome.sessions, credit: outcome.credit };
}

// ── Family members — Terms §8.5, Privacy §2.2 and §17 ─────────────────────

export async function addFamilyMember(input: {
  patientPackageId: string;
  name: string;
  email: string;
  /** Privacy §17.1 — the holder may share these details and has told them. */
  consent: boolean;
}): Promise<ActionResult & { member?: WalletPackageMember }> {
  const t = await getTranslations("packagesPlus");
  const tErrors = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: tErrors("notSignedIn") };

  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (!input.consent) return { success: false, error: t("familyConsentRequired") };
  if (name.length < 2) return { success: false, error: t("familyNameRequired") };
  if (!EMAIL_PATTERN.test(email)) return { success: false, error: tErrors("invalidEmailAddress") };
  if (email === confirmedEmailOf(user) || email === user.email?.trim().toLowerCase()) {
    return { success: false, error: t("familySelf") };
  }

  // Each add mails someone, so it is throttled per holder.
  const rl = await checkRateLimit({
    bucket: "package-family-add",
    max: 10,
    windowSeconds: 3600,
    identifier: user.id,
  });
  if (!rl.success) {
    return { success: false, error: tErrors("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const admin = createAdminClient();
  const { data: pkg } = await admin
    .from("patient_packages")
    .select("*")
    .eq("id", input.patientPackageId)
    .maybeSingle();
  if (!pkg || pkg.patient_id !== user.id) return { success: false, error: tErrors("packageNotFound") };
  if (pkg.canceled_at) return { success: false, error: t("familyPackageClosed") };

  const { data: active, error: readError } = await admin
    .from("package_family_members")
    .select("id, member_email")
    .eq("patient_package_id", pkg.id as string)
    .is("revoked_at", null);
  if (readError) {
    console.error("[addFamilyMember] read failed:", readError);
    return { success: false, error: t("familyAddFailed") };
  }
  if ((active ?? []).some((m) => m.member_email === email)) {
    return { success: false, error: t("familyDuplicate") };
  }
  if ((active ?? []).length >= MAX_FAMILY_MEMBERS) {
    return { success: false, error: t("familyLimit", { max: MAX_FAMILY_MEMBERS }) };
  }

  const { data: created, error } = await admin
    .from("package_family_members")
    .insert({
      patient_package_id: pkg.id,
      holder_id: user.id,
      member_name: name,
      member_email: email,
      consent_confirmed_at: new Date().toISOString(),
    })
    .select("id, created_at")
    .single();
  if (error || !created) {
    // The partial unique index is the real guard against a double add.
    if (error?.code === "23505") return { success: false, error: t("familyDuplicate") };
    console.error("[addFamilyMember] insert failed:", error);
    return { success: false, error: t("familyAddFailed") };
  }

  const { data: holder } = await admin
    .from("users")
    .select("full_name")
    .eq("id", user.id)
    .maybeSingle();
  await notifyFamilyMemberAdded({
    memberName: name,
    memberEmail: email,
    holderName: (holder?.full_name as string) ?? "",
    packageName: (pkg.package_name as string) ?? "",
    catalogueId: (pkg.package_id as string | null) ?? null,
  });

  return {
    success: true,
    member: { id: created.id as string, name, email, createdAt: created.created_at as string },
  };
}

/** The holder withdraws someone's access. The row stays, marked revoked. */
export async function revokeFamilyMember(memberId: string): Promise<ActionResult> {
  const t = await getTranslations("packagesPlus");
  const tErrors = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: tErrors("notSignedIn") };

  const { data, error } = await createAdminClient()
    .from("package_family_members")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", memberId)
    .eq("holder_id", user.id)
    .is("revoked_at", null)
    .select("id");
  if (error || !data || data.length === 0) return { success: false, error: t("familyRevokeFailed") };
  return { success: true };
}

// ── Cancellation and refund — Terms §8.6, §9 ──────────────────────────────

export interface CancellationPreview {
  /** Null when the request can be made; otherwise why not. */
  block: CancellationBlock | null;
  /** The message for `block`, in the viewer's language. */
  blockMessage: string | null;
  packageName: string;
  purchasedAt: string | null;
  deadline: string | null;
  amountPaid: number;
  usedSessions: number;
  usedValue: number;
  fee: number;
  refund: number;
  remainingSessions: number;
  /** Set when the money goes back to someone else — a gift's buyer. */
  payerName: string | null;
}

const BLOCK_KEYS: Record<CancellationBlock, string> = {
  notFound: "cancelBlockNotFound",
  notAllowed: "cancelBlockNotAllowed",
  canceled: "cancelBlockCanceled",
  converted: "cancelBlockConverted",
  windowClosed: "cancelBlockWindowClosed",
  pending: "cancelBlockPending",
  nothingToRefund: "cancelBlockNothingToRefund",
  support: "cancelBlockSupport",
};

/** What cancelling would refund, or why it can't be done online. */
export async function previewPackageCancellation(
  target: CancellationTarget
): Promise<CancellationPreview | null> {
  const t = await getTranslations("packagesPlus");
  const locale = (await getLocale()) as Locale;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const check = await checkCancellation(target, user.id);
  const resolved = check.resolved;
  let packageName = resolved?.packageName ?? "";
  if (resolved?.catalogueId && locale === "en") {
    const { data: row } = await createAdminClient()
      .from("treatment_packages")
      .select("name, name_en")
      .eq("id", resolved.catalogueId)
      .maybeSingle();
    packageName = localisedSnapshotName(packageName, row, locale);
  }

  return {
    block: check.block,
    blockMessage: check.block ? t(BLOCK_KEYS[check.block]) : null,
    packageName,
    purchasedAt: resolved?.purchasedAt ?? null,
    deadline: check.deadline,
    amountPaid: resolved?.amountPaid ?? 0,
    usedSessions: check.outcome?.usedSessions ?? 0,
    usedValue: check.outcome?.usedValue ?? 0,
    fee: check.outcome?.fee ?? 0,
    refund: check.outcome?.refund ?? 0,
    remainingSessions: resolved?.remainingSessions ?? 0,
    payerName:
      resolved && resolved.payer.id !== user.id ? resolved.payer.name ?? t("buyerFallback") : null,
  };
}

/**
 * Ask for the package to be cancelled and refunded. Nothing changes until an
 * admin approves on /admin/refund-requests; the figures recorded here are
 * recomputed then.
 */
export async function requestPackageCancellation(
  target: CancellationTarget,
  reason: string
): Promise<ActionResult> {
  const t = await getTranslations("packagesPlus");
  const tErrors = await getTranslations("actionErrors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: tErrors("notSignedIn") };

  const rl = await checkRateLimit({
    bucket: "package-cancel",
    max: 5,
    windowSeconds: 600,
    identifier: user.id,
  });
  if (!rl.success) {
    return { success: false, error: tErrors("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const check = await checkCancellation(target, user.id);
  if (check.block || !check.resolved || !check.outcome) {
    return { success: false, error: t(BLOCK_KEYS[check.block ?? "notFound"]) };
  }
  const { resolved, outcome } = check;

  const { error } = await createAdminClient()
    .from("package_cancellation_requests")
    .insert({
      patient_package_id: (resolved.patientPackage?.id as string | undefined) ?? null,
      package_gift_id: (resolved.gift?.id as string | undefined) ?? null,
      requested_by: user.id,
      payer_id: resolved.payer.id,
      payer_name: resolved.payer.name,
      payer_email: resolved.payer.email,
      package_name: resolved.packageName,
      purchased_at: resolved.purchasedAt,
      amount_paid: resolved.amountPaid,
      used_sessions: outcome.usedSessions,
      used_value: outcome.usedValue,
      cancellation_fee: outcome.fee,
      refund_amount: outcome.refund,
      reason: reason.trim().slice(0, 1000) || null,
      status: "pending",
    });
  if (error) {
    // One pending request per package / gift, enforced by a partial unique index.
    if (error.code === "23505") return { success: false, error: t("cancelBlockPending") };
    console.error("[requestPackageCancellation] insert failed:", error);
    return { success: false, error: t("cancelRequestFailed") };
  }

  const { data: requester } = await createAdminClient()
    .from("users")
    .select("full_name")
    .eq("id", user.id)
    .maybeSingle();
  await notifyAdminsOfCancellationRequest({
    requesterName: (requester?.full_name as string) ?? "",
    packageName: resolved.packageName,
    refundAmount: outcome.refund,
  });

  return { success: true };
}
