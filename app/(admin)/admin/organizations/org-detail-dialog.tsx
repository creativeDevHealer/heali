"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { fetchOrganizationDetail, updateOrganization } from "./actions";

type Tab = "details" | "employees" | "sends" | "plans";

const TABS: { key: Tab; labelKey: string }[] = [
  { key: "details", labelKey: "tabDetails" },
  { key: "employees", labelKey: "tabEmployees" },
  { key: "sends", labelKey: "tabSends" },
  { key: "plans", labelKey: "tabPlans" },
];

function formatDate(iso: string | null) {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

/** #97 — everything Heali admin can see and edit about one org account. */
export function OrgDetailDialog({
  orgId,
  onClose,
}: {
  orgId: string;
  onClose: () => void;
}) {
  const t = useTranslations("admin.organizations.detail");
  const tPanel = useTranslations("adminPanel.orgs");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("details");
  const [draft, setDraft] = useState<Record<string, string> | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["admin-organization", orgId],
    queryFn: () => fetchOrganizationDetail(orgId),
  });

  const { mutate: save, isPending: isSaving } = useMutation({
    mutationFn: () =>
      updateOrganization(orgId, {
        legalName: draft!.legalName,
        companyId: draft!.companyId,
        tradeName: draft!.tradeName,
        industry: draft!.industry,
        employeeCount: draft!.employeeCount ? Number(draft!.employeeCount) : null,
        contactEmail: draft!.contactEmail,
      }),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastUpdated"));
        queryClient.invalidateQueries({ queryKey: ["admin-organization", orgId] });
        queryClient.invalidateQueries({ queryKey: ["admin-organizations"] });
        setDraft(null);
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  // Seeded on first edit rather than in an effect, so the form never fights
  // a refetch that lands while the admin is typing.
  const startEditing = () => {
    if (!data) return;
    setDraft({
      legalName: data.org.legalName,
      companyId: data.org.companyId,
      tradeName: data.org.tradeName ?? "",
      industry: data.org.industry ?? "",
      employeeCount: data.org.employeeCount ? String(data.org.employeeCount) : "",
      contactEmail: data.org.contactEmail,
    });
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-[820px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {data ? data.org.tradeName || data.org.legalName : t("fallbackTitle")}
          </DialogTitle>
        </DialogHeader>

        {isLoading || !data ? (
          <div className="flex justify-center py-16">
            <Spinner />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2 border-b border-border pb-3">
              {TABS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  className={cn(
                    "rounded-full px-3.5 py-1.5 text-[14px] transition-colors",
                    tab === item.key
                      ? "bg-primary text-white"
                      : "bg-[#f4f7f7] text-foreground hover:bg-[#e8f0ef]"
                  )}
                >
                  {t(item.labelKey)}
                </button>
              ))}
            </div>

            {tab === "details" && (
              <div className="flex flex-col gap-4 pt-4">
                {draft ? (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <FormField label={t("fieldLegalName")} htmlFor="legalName" required>
                        <Input
                          id="legalName"
                          value={draft.legalName}
                          onChange={(e) => setDraft({ ...draft, legalName: e.target.value })}
                        />
                      </FormField>
                      <FormField label={t("fieldCompanyId")} htmlFor="companyId" required>
                        <Input
                          id="companyId"
                          value={draft.companyId}
                          onChange={(e) => setDraft({ ...draft, companyId: e.target.value })}
                        />
                      </FormField>
                      <FormField label={t("fieldTradeName")} htmlFor="tradeName">
                        <Input
                          id="tradeName"
                          value={draft.tradeName}
                          onChange={(e) => setDraft({ ...draft, tradeName: e.target.value })}
                        />
                      </FormField>
                      <FormField label={t("fieldIndustry")} htmlFor="industry">
                        <Input
                          id="industry"
                          value={draft.industry}
                          onChange={(e) => setDraft({ ...draft, industry: e.target.value })}
                        />
                      </FormField>
                      <FormField label={t("fieldEmployeeCount")} htmlFor="employeeCount">
                        <Input
                          id="employeeCount"
                          type="number"
                          value={draft.employeeCount}
                          onChange={(e) => setDraft({ ...draft, employeeCount: e.target.value })}
                        />
                      </FormField>
                      <FormField label={t("fieldContactEmail")} htmlFor="contactEmail" required>
                        <Input
                          id="contactEmail"
                          type="email"
                          value={draft.contactEmail}
                          onChange={(e) => setDraft({ ...draft, contactEmail: e.target.value })}
                        />
                      </FormField>
                    </div>
                    <div className="flex gap-3">
                      <Button disabled={isSaving} onClick={() => save()}>
                        {tCommon("save")}
                      </Button>
                      <Button
                        variant="secondary"
                        className="bg-[#f4f7f7]"
                        onClick={() => setDraft(null)}
                      >
                        {tCommon("cancel")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <dl className="grid gap-3 sm:grid-cols-2">
                      <Field label={t("fieldLegalName")} value={data.org.legalName} />
                      <Field label={t("fieldCompanyId")} value={data.org.companyId} />
                      <Field label={t("fieldTradeName")} value={data.org.tradeName ?? "—"} />
                      <Field label={t("fieldIndustry")} value={data.org.industry ?? "—"} />
                      <Field
                        label={t("fieldReportedEmployeeCount")}
                        value={data.org.employeeCount ? String(data.org.employeeCount) : "—"}
                      />
                      <Field label={t("fieldContactEmail")} value={data.org.contactEmail} />
                      <Field label={t("fieldRegisteredAt")} value={formatDate(data.org.createdAt)} />
                      <Field label={t("fieldTotalSpent")} value={`₪${data.org.totalSpent}`} />
                    </dl>
                    {/* Admin requirements 2026-09 — the contact people by name */}
                    <div>
                      <p className="mb-1.5 text-[13px] text-muted-foreground">{tPanel("contactsTitle")}</p>
                      {data.org.contacts.length === 0 ? (
                        <p className="text-[15px] text-foreground">—</p>
                      ) : (
                        <ul className="flex flex-col gap-1 text-[15px]">
                          {data.org.contacts.map((c) => (
                            <li key={c.email}>
                              {c.name || c.email}
                              {c.isOwner && (
                                <span className="ms-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                                  {tPanel("ownerTag")}
                                </span>
                              )}
                              <span className="ms-2 text-[13px] text-muted-foreground" dir="ltr">{c.email}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div>
                      <Button variant="secondary" className="bg-[#f4f7f7]" onClick={startEditing}>
                        {t("editDetails")}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            {tab === "employees" && (
              <Table
                head={[t("empColName"), t("empColEmail"), t("empColDepartment")]}
                rows={data.employees.map((e) => [e.fullName, e.email, e.department ?? "—"])}
                empty={t("emptyEmployees")}
              />
            )}

            {tab === "sends" && (
              <Table
                head={[
                  t("sendColType"),
                  t("sendColRecipients"),
                  t("sendColClaimed"),
                  t("sendColPerEmployee"),
                  t("sendColTotal"),
                  t("sendColSentAt"),
                ]}
                rows={data.sends.map((s) => [
                  s.label,
                  String(s.recipients),
                  String(s.claimed),
                  `₪${s.perEmployee}`,
                  `₪${s.total}`,
                  s.sentAt
                    ? formatDate(s.sentAt)
                    : t("scheduledFor", { date: formatDate(s.scheduledFor) }),
                ])}
                empty={t("emptySends")}
              />
            )}

            {tab === "plans" && (
              <Table
                head={[
                  t("planColName"),
                  t("planColMembers"),
                  t("planColPerEmployee"),
                  t("planColStart"),
                  t("planColEnd"),
                  t("planColStatus"),
                ]}
                rows={data.plans.map((p) => [
                  p.name,
                  String(p.members),
                  `₪${p.amountPerEmployee}`,
                  formatDate(p.startDate),
                  formatDate(p.endDate),
                  p.cancelled ? t("planCancelled") : t("planActive"),
                ])}
                empty={t("emptyPlans")}
              />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="text-[15px] text-foreground">{value}</dd>
    </div>
  );
}

function Table({
  head,
  rows,
  empty,
}: {
  head: string[];
  rows: string[][];
  empty: string;
}) {
  if (rows.length === 0) {
    return <p className="py-8 text-center text-[14px] text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto pt-4">
      <table className="w-full text-[14px]">
        <thead>
          <tr className="border-b border-border text-[13px] text-muted-foreground">
            {head.map((h) => (
              <th key={h} className="px-3 py-2 text-start font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-border/50 last:border-0">
              {row.map((value, j) => (
                <td key={j} className="px-3 py-2 text-foreground">
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
