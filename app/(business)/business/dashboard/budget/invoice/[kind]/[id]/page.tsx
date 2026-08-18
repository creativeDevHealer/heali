import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchMyOrg } from "../../../../../actions";
import { PrintButton } from "./print-button";

/**
 * Purchase invoice — B2B note #35.7.
 *
 * Rendered as a print-styled page rather than a generated PDF file: the
 * browser's own "save as PDF" produces the same artifact without adding a PDF
 * toolchain, and the invoice stays selectable text for accounting software.
 */
export default async function InvoicePage({
  params,
}: {
  params: Promise<{ kind: string; id: string }>;
}) {
  const { kind, id } = await params;
  const t = await getTranslations("business.budget.invoice");
  const locale = await getLocale();
  const dateLocale = locale === "he" ? "he-IL" : "en-GB";
  const org = await fetchMyOrg();
  if (!org || (kind !== "gift" && kind !== "retainer")) notFound();

  const admin = createAdminClient();

  let line: {
    date: string;
    label: string;
    employees: number;
    perEmployee: number;
    total: number;
    reference: string;
  } | null = null;

  if (kind === "gift") {
    const { data } = await admin
      .from("org_gift_sends")
      .select("id, package_label, recipient_count, amount_per_employee, total_amount, sent_at")
      .eq("id", id)
      .eq("org_id", org.id)
      .maybeSingle();
    if (data) {
      line = {
        date: (data.sent_at as string) ?? "",
        label: data.package_label as string,
        employees: Number(data.recipient_count) || 0,
        perEmployee: Number(data.amount_per_employee) || 0,
        total: Number(data.total_amount) || 0,
        reference: (data.id as string).slice(0, 8).toUpperCase(),
      };
    }
  } else {
    const { data } = await admin
      .from("org_retainer_charges")
      .select("id, billing_month, member_count, amount, charged_at, org_retainer_plans!inner ( name, org_id, amount_per_employee )")
      .eq("id", id)
      .eq("org_retainer_plans.org_id", org.id)
      .maybeSingle();
    if (data) {
      const plan = data.org_retainer_plans as unknown as {
        name: string;
        amount_per_employee: string;
      };
      line = {
        date: (data.charged_at as string) ?? (data.billing_month as string),
        label: t("retainerLine", { name: plan.name }),
        employees: Number(data.member_count) || 0,
        perEmployee: Number(plan.amount_per_employee) || 0,
        total: Number(data.amount) || 0,
        reference: (data.id as string).slice(0, 8).toUpperCase(),
      };
    }
  }

  if (!line) notFound();

  const vatRate = 0.18;
  const beforeVat = Number((line.total / (1 + vatRate)).toFixed(2));
  const vat = Number((line.total - beforeVat).toFixed(2));

  return (
    <div className="mx-auto max-w-[760px]">
      <div className="print:hidden">
        <PrintButton />
      </div>

      <article className="rounded-[14px] border border-border bg-white p-8 print:border-0 print:p-0">
        <header className="flex items-start justify-between gap-4 border-b border-border pb-6">
          <div>
            <p className="text-[13px] text-muted-foreground">
              {t("invoiceNumber", { reference: line.reference })}
            </p>
            <p className="text-[13px] tabular-nums text-muted-foreground">
              {line.date ? new Date(line.date).toLocaleDateString(dateLocale) : "—"}
            </p>
          </div>
          <div className="text-end">
            <p className="text-[22px] font-semibold text-primary">Heali</p>
            <p className="text-[13px] text-muted-foreground">{t("tagline")}</p>
          </div>
        </header>

        <section className="py-6">
          <p className="text-[13px] text-muted-foreground">{t("billedTo")}</p>
          <p className="text-[17px] font-medium text-foreground">
            {org.tradeName || org.legalName}
          </p>
          <p className="text-[14px] text-muted-foreground">{org.contactEmail}</p>
        </section>

        <table className="w-full text-[15px]">
          <thead>
            <tr className="border-y border-border text-[13px] text-muted-foreground">
              <th className="py-2 text-start font-normal">{t("colDescription")}</th>
              <th className="py-2 text-start font-normal">{t("colEmployees")}</th>
              <th className="py-2 text-start font-normal">{t("colPerEmployee")}</th>
              <th className="py-2 text-start font-normal">{t("colTotal")}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="py-3 text-foreground">{line.label}</td>
              <td className="py-3 tabular-nums text-foreground">{line.employees}</td>
              <td className="py-3 tabular-nums text-foreground">₪{line.perEmployee}</td>
              <td className="py-3 tabular-nums text-foreground">₪{line.total}</td>
            </tr>
          </tbody>
        </table>

        <dl className="mt-6 flex flex-col gap-1.5 border-t border-border pt-4 text-[15px]">
          <Row label={t("beforeVat")} value={`₪${beforeVat}`} />
          <Row
            label={t("vat", { rate: Math.round(vatRate * 100) })}
            value={`₪${vat}`}
          />
          <Row label={t("totalDue")} value={`₪${line.total}`} strong />
        </dl>

        <p className="mt-8 text-[13px] text-muted-foreground">{t("footerNote")}</p>
      </article>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between">
      <dd className={strong ? "font-semibold tabular-nums text-foreground" : "tabular-nums text-foreground"}>
        {value}
      </dd>
      <dt className={strong ? "font-semibold text-foreground" : "text-muted-foreground"}>
        {label}
      </dt>
    </div>
  );
}
