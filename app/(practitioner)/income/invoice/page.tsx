import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatIsoDate, formatPeriodLabel, resolveCurrentPeriod } from "@/lib/income/period";
import { fetchPayoutSettings, payoutForBooking, vatStatusOf } from "@/lib/payouts/amounts";
import { wherePayable } from "@/lib/payouts/eligibility";
import { PrintButton } from "./print-button";

/**
 * The therapist's invoice document — therapist notes T67 and T70.
 *
 * Every field the spec lists is populated from the profile and the QR-verified
 * sessions for the period; nothing is typed by hand. Rendered as a print-styled
 * page so the browser's own "save as PDF" produces the file, which keeps the
 * document as selectable text for accounting software.
 *
 * The exact layout and legal wording still need Moshiko's approval (T67/T70) —
 * the content below is complete per the spec's field list, and the visual
 * treatment is what changes if he asks for something different.
 */

/** Keys are the persisted `vat_status` values; the label comes from the catalog. */
const VAT_LABEL_KEYS: Record<string, string> = {
  exempt: "vatExempt",
  registered: "vatRegistered",
  company: "vatCompany",
};

export default async function InvoiceDocumentPage() {
  const t = await getTranslations("practitioner.income");
  const locale = await getLocale();
  const dateLocale = locale === "he" ? "he-IL" : "en-GB";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) notFound();

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("practitioner_profiles")
    .select("id, display_name, clinic_addresses, users!inner ( full_name )")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!profile) notFound();

  const { period } = resolveCurrentPeriod();

  const [{ data: business }, { data: bookings }, { data: invoice }] = await Promise.all([
    admin
      .from("practitioner_bank_details")
      .select("business_number, vat_status, bank_name, bank_account_number, bank_branch_number, bank_number")
      .eq("practitioner_id", profile.id)
      .maybeSingle(),
    // The payout eligibility rule — the same sessions My Income totals.
    wherePayable(
      admin
        .from("bookings")
        .select("id, price_at_booking, patient_package_id")
        .eq("practitioner_id", profile.id)
    )
      .gte("scheduled_date", period.start)
      .lte("scheduled_date", period.end),
    admin
      .from("practitioner_invoices")
      .select("sessions, amount, status, submitted_at")
      .eq("practitioner_id", profile.id)
      .eq("period_start", period.start)
      .maybeSingle(),
  ]);

  // A submitted invoice shows the frozen numbers; a draft reflects the sessions
  // as they stand right now — at what Heali pays, not what the patient paid.
  const sessions = invoice?.sessions ?? bookings?.length ?? 0;
  let amount: number;
  if (invoice?.amount !== undefined && invoice?.amount !== null) {
    amount = Number(invoice.amount);
  } else {
    const settings = await fetchPayoutSettings();
    const vatStatus = vatStatusOf(business?.vat_status);
    amount = Number(
      (bookings ?? [])
        .reduce((sum, b) => sum + payoutForBooking(b, settings, vatStatus), 0)
        .toFixed(2)
    );
  }
  const pricePerSession = sessions > 0 ? Number((amount / sessions).toFixed(2)) : 0;

  const owner = profile.users as unknown as { full_name: string | null };
  const addresses = (profile.clinic_addresses as string[]) ?? [];

  return (
    <div className="mx-auto max-w-[760px]">
      <div className="print:hidden">
        <PrintButton />
      </div>

      <article className="rounded-[14px] border border-border bg-white p-8 print:border-0 print:p-0">
        <header className="flex items-start justify-between gap-4 border-b border-border pb-6">
          <div>
            <p className="text-[13px] text-muted-foreground">{t("invoice.docTitle")}</p>
            <p className="text-[13px] tabular-nums text-muted-foreground">
              {invoice?.submitted_at
                ? new Date(invoice.submitted_at as string).toLocaleDateString(dateLocale)
                : new Date().toLocaleDateString(dateLocale)}
            </p>
          </div>
          <div className="text-end">
            <p className="text-[22px] font-semibold text-primary">
              {owner.full_name ?? profile.display_name}
            </p>
            <p className="text-[13px] text-muted-foreground">
              {VAT_LABEL_KEYS[(business?.vat_status as string) ?? ""]
                ? t(VAT_LABEL_KEYS[business?.vat_status as string])
                : "—"}
            </p>
          </div>
        </header>

        {/* T70 — issued by */}
        <section className="grid gap-6 py-6 sm:grid-cols-2">
          <div>
            <h2 className="mb-2 text-[13px] text-muted-foreground">{t("invoice.from")}</h2>
            <p className="text-[16px] font-medium text-foreground">
              {owner.full_name ?? profile.display_name}
            </p>
            <p className="text-[14px] text-muted-foreground">
              {t("businessNumberLabel")}: {(business?.business_number as string) ?? "—"}
            </p>
            <p className="text-[14px] text-muted-foreground">{addresses[0] ?? "—"}</p>
          </div>
          <div>
            <h2 className="mb-2 text-[13px] text-muted-foreground">{t("invoice.to")}</h2>
            <p className="text-[16px] font-medium text-foreground">{t("invoice.companyName")}</p>
          </div>
        </section>

        {/* T70 — service details */}
        <table className="w-full text-[15px]">
          <thead>
            <tr className="border-y border-border text-[13px] text-muted-foreground">
              <th className="py-2 text-start font-normal">{t("invoice.colDescription")}</th>
              <th className="py-2 text-start font-normal">{t("invoice.colQuantity")}</th>
              <th className="py-2 text-start font-normal">{t("invoice.colUnitPrice")}</th>
              <th className="py-2 text-start font-normal">{t("invoice.colTotal")}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="py-3 text-foreground">
                {t("invoice.lineItem", { period: formatPeriodLabel(period, locale) })}
                <span className="block text-[13px] text-muted-foreground">
                  {formatIsoDate(period.start)} – {formatIsoDate(period.end)}
                </span>
              </td>
              <td className="py-3 tabular-nums text-foreground">{sessions}</td>
              <td className="py-3 tabular-nums text-foreground">₪{pricePerSession}</td>
              <td className="py-3 tabular-nums text-foreground">₪{amount}</td>
            </tr>
          </tbody>
        </table>

        <p className="mt-4 border-t border-border pt-4 text-end text-[17px] font-semibold tabular-nums text-foreground">
          {t("totalDue")}: ₪{amount}
        </p>

        {/* T70 — bank details for the transfer */}
        <section className="mt-8 rounded-[10px] bg-[#fafafa] p-4">
          <h2 className="mb-2 text-[13px] text-muted-foreground">{t("invoice.bankTransfer")}</h2>
          <dl className="grid gap-2 text-[14px] sm:grid-cols-2">
            <Row label={t("invoice.bank")} value={(business?.bank_name as string) ?? "—"} />
            <Row label={t("invoice.bankNumber")} value={(business?.bank_number as string) ?? "—"} />
            <Row
              label={t("invoice.branch")}
              value={(business?.bank_branch_number as string) ?? "—"}
            />
            <Row
              label={t("invoice.account")}
              value={(business?.bank_account_number as string) ?? "—"}
            />
          </dl>
        </section>

        <p className="mt-6 text-[13px] text-muted-foreground">{t("invoice.paymentTerms")}</p>
      </article>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dd className="tabular-nums text-foreground">{value}</dd>
      <dt className="text-muted-foreground">{label}</dt>
    </div>
  );
}
