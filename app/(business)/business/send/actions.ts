"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { orgGiftEmail } from "@/lib/email/templates";
import { orgInvoiceEmail } from "@/lib/email/b2b-templates";
import { localeForEmail, localesForEmails } from "@/lib/email/locale";
import { fetchMyOrg } from "../actions";
import { fetchB2bSettings, localisedGiftPackage } from "@/lib/settings/b2b";
import { type GiftPackageKey } from "./constants";
import { getLocale, getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/request";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface SendGiftInput {
  employeeIds: string[];
  /** Employees added for this send only, never persisted to the roster (#59). */
  adHocRecipients: { fullName: string; email: string }[];
  packageKey: GiftPackageKey;
  amountPerEmployee: number;
  /** null sends immediately; a date defers it (#66). */
  sendOn: string | null;
}

export interface SendGiftResult extends ActionResult {
  giftSendId?: string;
  recipientCount?: number;
  totalAmount?: number;
}

/**
 * Create a gift send — B2B notes #54–#70.
 *
 * Recipients are snapshotted onto `org_gift_recipients` at send time rather
 * than referenced live, so later edits to the roster (or removing an employee)
 * can't rewrite who was sent what. Each recipient gets a single-use claim
 * token, which is what the gift email links to (#71).
 *
 * Payment is not taken here — the wizard's payment step runs first and this is
 * called once it succeeds. Until CardCom is wired for org charges the send is
 * recorded with payment_status "pending".
 */
export async function createGiftSend(input: SendGiftInput): Promise<SendGiftResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };

  // Re-read the configured minimum here rather than trusting the client: the
  // admin can change it, and the wizard's copy may be stale.
  const settings = await fetchB2bSettings();
  if (input.amountPerEmployee < settings.minGiftAmount) {
    return { success: false, error: t("minAmountPerEmployee", { amount: settings.minGiftAmount }) };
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

  // The whole package row, not just its label: `package_label` below is the
  // stored record of what was bought and stays canonical Hebrew whoever sent
  // it, while the emails further down render the same package in each reader's
  // own language.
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
      // Sent straight away unless scheduled; the scheduled job stamps it later.
      sent_at: input.sendOn ? null : new Date().toISOString(),
      payment_status: "pending",
    })
    .select("id")
    .single();

  if (error || !send) {
    console.error("[createGiftSend] insert failed:", error);
    return { success: false, error: t("giftSendCreateFailed") };
  }

  const { data: insertedRecipients, error: recipientError } = await admin
    .from("org_gift_recipients")
    .insert(
      finalRecipients.map((r) => ({
        gift_send_id: send.id,
        employee_id: r.employee_id,
        full_name: r.full_name,
        email: r.email,
      }))
    )
    .select("full_name, email, claim_token");

  if (recipientError) {
    console.error("[createGiftSend] recipients failed:", recipientError);
    // Don't leave a send with no recipients — it would show in history as a
    // charge with nobody attached.
    await admin.from("org_gift_sends").delete().eq("id", send.id);
    return { success: false, error: t("giftRecipientsSaveFailed") };
  }

  // #70/#71 — a scheduled send stays silent until its date arrives; the job
  // that stamps `sent_at` is what mails those.
  if (!input.sendOn) {
    const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    const orgName = org.tradeName || org.legalName;
    // The whole roster is mailed at once, so their languages are resolved in a
    // single lookup — asking per recipient would turn one send into N queries.
    // Anyone with no Heali account simply isn't in the map and gets Hebrew.
    const recipientLocales = await localesForEmails(
      (insertedRecipients ?? []).map((r: Record<string, unknown>) => r.email as string)
    );
    await Promise.all(
      (insertedRecipients ?? []).map((r: Record<string, unknown>) => {
        const recipientEmail = r.email as string;
        const recipientLocale =
          recipientLocales.get(recipientEmail.trim().toLowerCase()) ?? "he";
        const template = orgGiftEmail({
          fullName: r.full_name as string,
          orgName,
          // The package name is the subject of the sentence this email is
          // built around, so it follows the email's language, not the sender's.
          packageLabel: pkg ? localisedGiftPackage(pkg, recipientLocale).label : label,
          amount: input.amountPerEmployee,
          claimLink: `${base}/claim/${r.claim_token as string}`,
          locale: recipientLocale,
        });
        // One bad address shouldn't fail the whole send — the gift is already
        // recorded and the recipient can be re-sent from history.
        return sendEmail({
          to: recipientEmail,
          subject: template.subject,
          html: template.html,
        });
      })
    );
  }

  // #84 — invoice notice to the HR contact, generated from the company details
  // captured at registration.
  if (!input.sendOn) {
    const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    // Org-facing mail follows the HR contact's own stored preference.
    const invoiceLocale = await localeForEmail(org.contactEmail);
    const invoiceLabel = pkg ? localisedGiftPackage(pkg, invoiceLocale).label : label;
    const invoice = orgInvoiceEmail({
      orgName: org.tradeName || org.legalName,
      description:
        invoiceLocale === "en"
          ? `${invoiceLabel} — ${finalRecipients.length} ${finalRecipients.length === 1 ? "employee" : "employees"}`
          : `${invoiceLabel} — ${finalRecipients.length} ${finalRecipients.length === 1 ? "עובד" : "עובדים"}`,
      amount: total,
      invoiceLink: `${base}/business/dashboard/budget/invoice/gift/${send.id}`,
      locale: invoiceLocale,
    });
    await sendEmail({
      to: org.contactEmail,
      subject: invoice.subject,
      html: invoice.html,
    });
  }

  return {
    success: true,
    giftSendId: send.id as string,
    recipientCount: finalRecipients.length,
    totalAmount: total,
  };
}

export interface GiftConfig {
  packages: { key: string; label: string; description: string }[];
  presets: number[];
  minAmount: number;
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
    presets: settings.amountPresets,
    minAmount: settings.minGiftAmount,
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
