"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Mail, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  fetchOrganizations,
  sendOrganizationEmail,
  setOrganizationSuspended,
  type AdminOrgRow,
} from "./actions";
import { OrgDetailDialog } from "./org-detail-dialog";

export default function AdminOrganizationsPage() {
  const t = useTranslations("admin.organizations");
  const tPanel = useTranslations("adminPanel.orgs");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<AdminOrgRow | null>(null);
  // Admin requirements 2026-09 — email organizations from the system.
  const [selected, setSelected] = useState<string[]>([]);
  const [emailTargets, setEmailTargets] = useState<string[] | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  const { data: orgs = [], isLoading } = useQuery({
    queryKey: ["admin-organizations"],
    queryFn: fetchOrganizations,
  });

  const { mutate: toggleSuspended } = useMutation({
    mutationFn: (org: AdminOrgRow) => setOrganizationSuspended(org.id, !org.suspended),
    onSuccess: (result, org) => {
      if (result.success) {
        toast.success(org.suspended ? t("toastReactivated") : t("toastSuspended"));
        queryClient.invalidateQueries({ queryKey: ["admin-organizations"] });
      } else toast.error(result.error ?? tCommon("error"));
      setSuspendTarget(null);
    },
  });

  const { mutate: sendEmail, isPending: isSending } = useMutation({
    mutationFn: () => sendOrganizationEmail(emailTargets ?? [], subject, body),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(tPanel("sentToast", { count: result.sent ?? 0 }));
        setEmailTargets(null);
        setSubject("");
        setBody("");
        setSelected([]);
      } else toast.error(result.error ?? tCommon("error"));
    },
    onError: () => toast.error(tCommon("error")),
  });

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orgs;
    return orgs.filter(
      (o) =>
        o.legalName.toLowerCase().includes(q) ||
        (o.tradeName ?? "").toLowerCase().includes(q) ||
        o.contactEmail.toLowerCase().includes(q) ||
        o.companyId.includes(q) ||
        o.contacts.some((c) => c.name.toLowerCase().includes(q))
    );
  }, [orgs, search]);

  const allVisibleSelected = visible.length > 0 && visible.every((o) => selected.includes(o.id));
  const toggleAll = () =>
    setSelected(allVisibleSelected ? [] : visible.map((o) => o.id));
  const toggleOne = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[28px] font-bold text-black md:text-[36px]">{t("title")}</h1>
          {/* Admin requirements 2026-09 — "how many organizations we have" */}
          {!isLoading && (
            <span className="rounded-full bg-[#f4f7f7] px-3 py-1 text-[14px] tabular-nums text-foreground">
              {tPanel("count", { count: orgs.length })}
            </span>
          )}
        </div>
        <div className="flex items-center gap-4">
          <Button
            type="button"
            disabled={selected.length === 0}
            onClick={() => setEmailTargets(selected)}
            className="gap-2 bg-accent text-black"
          >
            <Mail className="size-4" />
            {tPanel("emailSelected", { count: selected.length })}
          </Button>
          <Link
            href="/admin/organizations/transactions"
            className="text-[14px] text-primary hover:underline"
          >
            {t("transactionsLink")}
          </Link>
        </div>
      </div>
      <p className="mb-6 text-[14px] text-muted-foreground">{t("subtitle")}</p>

      <div className="relative mb-4 max-w-[360px]">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("searchPlaceholder")}
          className="ps-9"
        />
      </div>

      {isLoading ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : visible.length === 0 ? (
        <div className="rounded-[12px] border border-border bg-white py-12 text-center text-muted-foreground">
          {t("empty")}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[12px] border border-border bg-white">
          <table className="w-full min-w-[1100px] text-[14px]">
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="px-4 py-3 text-start font-medium">
                  <input
                    type="checkbox"
                    aria-label={tPanel("selectAll")}
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                    className="size-4 accent-primary"
                  />
                </th>
                <th className="px-4 py-3 text-start font-medium">{t("colOrg")}</th>
                <th className="px-4 py-3 text-start font-medium">{tPanel("colContacts")}</th>
                <th className="px-4 py-3 text-start font-medium">{tPanel("colPlan")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colCompanyId")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colEmployees")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colGifts")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colSpend")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colStatus")}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visible.map((org) => (
                <tr key={org.id} className="border-b border-border/50 align-top last:border-0">
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label={org.tradeName || org.legalName}
                      checked={selected.includes(org.id)}
                      onChange={() => toggleOne(org.id)}
                      className="size-4 accent-primary"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setDetailId(org.id)}
                      className="font-medium text-black hover:underline"
                    >
                      {org.tradeName || org.legalName}
                    </button>
                    <span className="block text-[13px] text-muted-foreground">{org.industry ?? "—"}</span>
                  </td>
                  <td className="px-4 py-3">
                    {org.contacts.length === 0 ? (
                      <span className="text-muted-foreground">{org.contactEmail}</span>
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {org.contacts.map((c) => (
                          <li key={c.email}>
                            <span className="text-black">{c.name || c.email}</span>
                            {c.isOwner && (
                              <span className="ms-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                                {tPanel("ownerTag")}
                              </span>
                            )}
                            <span className="block text-[12px] text-muted-foreground" dir="ltr">
                              {c.email}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {org.activePlanNames.length > 0 ? (
                      <span className="text-black">{org.activePlanNames.join(", ")}</span>
                    ) : org.lastGiftLabel ? (
                      <span className="text-muted-foreground">
                        {tPanel("lastGift", { label: org.lastGiftLabel })}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{tPanel("noPlan")}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">{org.companyId}</td>
                  <td className="px-4 py-3 tabular-nums text-black">{org.employees}</td>
                  <td className="px-4 py-3 tabular-nums text-black">{org.giftsSent}</td>
                  <td className="px-4 py-3 tabular-nums text-black">₪{org.totalSpent}</td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                        org.suspended
                          ? "bg-[#f1f5f4] text-[#4a6260]"
                          : "bg-[#e0ffed] text-[#0d8a27]"
                      )}
                    >
                      {org.suspended ? t("statusSuspended") : t("statusActive")}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col items-start gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEmailTargets([org.id])}
                        className="text-[13px] text-primary hover:underline"
                      >
                        {tPanel("emailAction")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSuspendTarget(org)}
                        className={cn(
                          "text-[13px] hover:underline",
                          org.suspended ? "text-primary" : "text-destructive"
                        )}
                      >
                        {org.suspended ? t("actionReactivate") : t("actionSuspend")}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {detailId && (
        <OrgDetailDialog orgId={detailId} onClose={() => setDetailId(null)} />
      )}

      {/* Compose — plain text, escaped server-side before it becomes an email */}
      <Dialog open={emailTargets !== null} onOpenChange={(next) => !next && setEmailTargets(null)}>
        <DialogContent className="max-w-[560px]">
          <DialogHeader>
            <DialogTitle>{tPanel("composeTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-[14px] text-muted-foreground">
            {tPanel("composeRecipients", { count: emailTargets?.length ?? 0 })}
          </p>
          <FormField label={tPanel("subjectLabel")} htmlFor="orgEmailSubject" required>
            <Input id="orgEmailSubject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </FormField>
          <FormField label={tPanel("bodyLabel")} htmlFor="orgEmailBody" required>
            <textarea
              id="orgEmailBody"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={8}
              className="w-full rounded-[10px] border border-border-input bg-white p-3 text-[15px]"
            />
          </FormField>
          <div className="flex gap-3">
            <Button
              disabled={isSending || !subject.trim() || !body.trim()}
              onClick={() => sendEmail()}
              className="gap-2"
            >
              {isSending ? <Spinner size="sm" className="border-white/30 border-t-white" /> : <Mail className="size-4" />}
              {tPanel("send")}
            </Button>
            <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setEmailTargets(null)}>
              {tCommon("cancel")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {suspendTarget && (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setSuspendTarget(null);
          }}
          title={
            suspendTarget.suspended
              ? t("confirmReactivateTitle", {
                  name: suspendTarget.tradeName || suspendTarget.legalName,
                })
              : t("confirmSuspendTitle", {
                  name: suspendTarget.tradeName || suspendTarget.legalName,
                })
          }
          description={
            suspendTarget.suspended
              ? t("confirmReactivateDescription")
              : t("confirmSuspendDescription")
          }
          confirmLabel={
            suspendTarget.suspended ? t("confirmReactivateLabel") : t("confirmSuspendLabel")
          }
          destructive={!suspendTarget.suspended}
          onConfirm={() => toggleSuspended(suspendTarget)}
        />
      )}
    </div>
  );
}
