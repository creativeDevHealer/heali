"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { fetchMyOrg } from "../actions";
import { fetchB2bSettings, localisedGiftPackage } from "@/lib/settings/b2b";
import { type GiftPackageKey } from "./constants";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import { isCardcomEnabled } from "@/lib/payments/cardcom";
import { startGiftPayment } from "@/lib/payments/org-payments";
import { deliverGiftSend, emailGiftInvoice } from "@/lib/business/gift-delivery";
import { syncOrgEventToCrm } from "@/lib/crm/gohighlevel";
import { isWholeCredits, minimumCreditAmount } from "@/lib/business/credits";

interface ActionResult {
  success: boolean;
  error?: string;
}

/** The company greeting is a short note in an email, not a letter. */
const MAX_GREETING_LENGTH = 500;

export interface SendGiftInput {
  employeeIds: string[];
  /** Employees added for this send only, never persisted to the roster (#59). */
  adHocRecipients: { fullName: string; email: string }[];
  packageKey: GiftPackageKey;
  amountPerEmployee: number;
  /** null sends immediately; a date defers it (#66). */
  sendOn: string | null;
  /** A greeting from the company, shown in every recipient's email (client notes, 2026-09-17). */
  greetingMessage?: string;
}

export interface SendGiftResult extends ActionResult {
  giftSendId?: string;
  recipientCount?: number;
  totalAmount?: number;
  /** CardCom's payment page — when set, the wizard sends the organisation there. */
  redirectUrl?: string;
}

/**
 * Create a gift send — B2B notes #54–#70.
 *
 * Recipients are snapshotted onto `org_gift_recipients` at send time rather
 * than referenced live, so later edits to the roster (or removing an employee)
 * can't rewrite who was sent what. Each recipient gets a single-use claim
 * token, which is what the gift email links to (#71).
 *
 * Paid for before anything is sent (client notes, 2026-09-17): with CardCom
 * connected the send is recorded unpaid and the organisation goes to the
 * payment page; recipients are mailed only once CardCom confirms the charge
 * (lib/payments/org-payments.ts). Without CardCom the send goes out as before,
 * recorded with payment_status "pending".
 */
export async function createGiftSend(input: SendGiftInput): Promise<SendGiftResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };

  // Re-read the configured minimum here rather than trusting the client: the
  // admin can change it, and the wizard's copy may be stale.
  const settings = await fetchB2bSettings();
  // Client notes 2026-10-20 — whole credits only, at least the minimum.
  const minAmount = minimumCreditAmount(settings.minGiftAmount, settings.creditPrice);
  if (!isWholeCredits(input.amountPerEmployee, settings.creditPrice)) {
    return { success: false, error: t("wholeCreditsRequired", { price: settings.creditPrice }) };
  }
  if (input.amountPerEmployee < minAmount) {
    return { success: false, error: t("minAmountPerEmployee", { amount: minAmount }) };
  }

  const greeting = input.greetingMessage?.trim() ?? "";
  if (greeting.length > MAX_GREETING_LENGTH) {
    return { success: false, error: t("greetingTooLong", { max: MAX_GREETING_LENGTH }) };
  }

  const admin = createAdminClient();

  // Resolve the selected roster employees, scoped to this org so an id from
  // another org can't be smuggled in.
  const { data: employees } = input.employeeIds.length
    ? await admin
        .from("org_employees")
        .select("id, full_name, email")
        .eq("org_id", org.id)
        .in("id", input.employeeIds)
    : { data: [] };

  const recipients = [
    ...(employees ?? []).map((e: Record<string, unknown>) => ({
      employee_id: e.id as string,
      full_name: e.full_name as string,
      email: (e.email as string).toLowerCase(),
    })),
    ...input.adHocRecipients.map((r) => ({
      employee_id: null,
      full_name: r.fullName.trim(),
      email: r.email.trim().toLowerCase(),
    })),
  ];

  // One credit per person even if they appear in both lists.
  const unique = new Map(recipients.map((r) => [r.email, r]));
  const finalRecipients = [...unique.values()];

  if (finalRecipients.length === 0) {
    return { success: false, error: t("selectAtLeastOneEmployee") };
  }

  // `package_label` is the stored record of what was bought and stays
  // canonical Hebrew whoever sent it; the emails render the same package in
  // each reader's own language.
  const pkg = settings.giftPackages.find((p) => p.key === input.packageKey);
  const label = pkg?.label ?? input.packageKey;
  const total = Number((input.amountPerEmployee * finalRecipients.length).toFixed(2));

  const { data: send, error } = await admin
    .from("org_gift_sends")
    .insert({
      org_id: org.id,
      package_label: label,
      package_key: input.packageKey,
      amount_per_employee: input.amountPerEmployee,
      recipient_count: finalRecipients.length,
      total_amount: total,
      send_on: input.sendOn,
      greeting_message: greeting || null,
      // Stamped when the recipients are actually mailed (lib/business/gift-delivery.ts).
      sent_at: null,
      payment_status: "pending",
    })
    .select("id")
    .single();

  if (error || !send) {
    console.error("[createGiftSend] insert failed:", error);
    return { success: false, error: t("giftSendCreateFailed") };
  }

  const { error: recipientError } = await admin.from("org_gift_recipients").insert(
    finalRecipients.map((r) => ({
      gift_send_id: send.id,
      employee_id: r.employee_id,
      full_name: r.full_name,
      email: r.email,
    }))
  );

  if (recipientError) {
    console.error("[createGiftSend] recipients failed:", recipientError);
    // Don't leave a send with no recipients — it would show in history as a
    // charge with nobody attached.
    await admin.from("org_gift_sends").delete().eq("id", send.id);
    return { success: false, error: t("giftRecipientsSaveFailed") };
  }

  const result = {
    success: true,
    giftSendId: send.id as string,
    recipientCount: finalRecipients.length,
    totalAmount: total,
  };

  // Client notes 2026-10-19/20 — creating the gift and assigning it are two
  // operational CRM events, keyed on the send so a repeat is recognisable.
  const giftCrm = (sendStatus: string) => {
    const details = {
      benefit_type: "heali_gifts",
      package_key: input.packageKey,
      amount_per_employee: input.amountPerEmployee,
      total_amount: total,
      send_on: input.sendOn,
    };
    syncOrgEventToCrm(
      "b2b_benefit_created",
      org.id,
      { eventId: `b2b_benefit_created:gift:${send.id as string}`, status: sendStatus },
      details
    );
    syncOrgEventToCrm(
      "b2b_benefit_assigned",
      org.id,
      { eventId: `b2b_benefit_assigned:gift:${send.id as string}`, status: sendStatus },
      { ...details, employee_count: finalRecipients.length }
    );
  };

  if (isCardcomEnabled()) {
    const count = finalRecipients.length;
    const payment = await startGiftPayment({
      sendId: send.id as string,
      total,
      // The line on CardCom's tax invoice, which is issued in Hebrew.
      description: `Heali Gifts — ${label} — ${count} ${count === 1 ? "עובד" : "עובדים"}`,
      orgName: org.legalName,
      contactEmail: org.contactEmail,
    });
    if ("error" in payment) {
      // Nothing was charged and nothing sent — don't keep an unpayable send.
      await admin.from("org_gift_sends").delete().eq("id", send.id);
      return { success: false, error: t("paymentStartFailed") };
    }
    giftCrm("awaiting_payment");
    return { ...result, redirectUrl: payment.url };
  }
  giftCrm(input.sendOn ? "scheduled" : "sent");

  // #70/#71 — a scheduled send stays silent until its date arrives; the job
  // that stamps `sent_at` is what mails those.
  if (!input.sendOn) {
    await deliverGiftSend(send.id as string);
    // #84 — invoice notice to the HR contact.
    await emailGiftInvoice(send.id as string);
  }

  return result;
}

export interface GiftConfig {
  packages: { key: string; label: string; description: string }[];
  presets: number[];
  minAmount: number;
  /** Shekels per credit, VAT included — amounts are whole credits (2026-10-20). */
  creditPrice: number;
  /** Whether the send is paid by card on CardCom's page before it goes out. */
  cardPayments: boolean;
}

/**
 * The wizard's package list, preset amounts and minimum — #94/#96.
 *
 * Read from platform settings rather than the constants file so the Heali team
 * can change any of them without a deploy. `constants.ts` remains the fallback
 * baked into the build.
 */
export async function fetchGiftConfig(): Promise<GiftConfig> {
  // The wizard shows these to whoever is signed in, so they follow the UI
  // language; a package nobody has translated still reads as its Hebrew.
  const locale = (await getLocale()) as Locale;
  const settings = await fetchB2bSettings();
  return {
    packages: settings.giftPackages.map((p) => ({
      key: p.key,
      ...localisedGiftPackage(p, locale),
    })),
    // Only whole-credit presets at or above the minimum; one, two and three
    // credits when admin left none that qualify.
    presets: (() => {
      const min = minimumCreditAmount(settings.minGiftAmount, settings.creditPrice);
      const valid = settings.amountPresets.filter(
        (amount) => isWholeCredits(amount, settings.creditPrice) && amount >= min
      );
      return valid.length > 0 ? valid : [1, 2, 3].map((n) => min + (n - 1) * settings.creditPrice);
    })(),
    minAmount: minimumCreditAmount(settings.minGiftAmount, settings.creditPrice),
    creditPrice: settings.creditPrice,
    cardPayments: isCardcomEnabled(),
  };
}

export interface DepartmentOption {
  name: string;
  count: number;
}

/** #63 — department filter options come from the roster itself. */
export async function fetchDepartments(): Promise<DepartmentOption[]> {
  const org = await fetchMyOrg();
  if (!org) return [];

  const admin = createAdminClient();
  const { data } = await admin
    .from("org_employees")
    .select("department")
    .eq("org_id", org.id)
    .not("department", "is", null);

  const counts = new Map<string, number>();
  for (const row of (data ?? []) as { department: string }[]) {
    counts.set(row.department, (counts.get(row.department) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, "he"));
}
