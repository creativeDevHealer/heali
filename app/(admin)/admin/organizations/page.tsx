"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  fetchOrganizations,
  setOrganizationSuspended,
  type AdminOrgRow,
} from "./actions";
import { OrgDetailDialog } from "./org-detail-dialog";

export default function AdminOrganizationsPage() {
  const t = useTranslations("admin.organizations");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<AdminOrgRow | null>(null);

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

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orgs;
    return orgs.filter(
      (o) =>
        o.legalName.toLowerCase().includes(q) ||
        (o.tradeName ?? "").toLowerCase().includes(q) ||
        o.contactEmail.toLowerCase().includes(q) ||
        o.companyId.includes(q)
    );
  }, [orgs, search]);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-bold text-black md:text-[36px]">{t("title")}</h1>
        <Link
          href="/admin/organizations/transactions"
          className="text-[14px] text-primary hover:underline"
        >
          {t("transactionsLink")}
        </Link>
      </div>
      <p className="mb-6 text-[14px] text-muted-foreground">{t("subtitle")}</p>

      <div className="relative mb-4 max-w-[360px]">
        <Search className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("searchPlaceholder")}
          className="pe-9"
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
          <table className="w-full min-w-[900px] text-[14px]">
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="px-4 py-3 text-start font-medium">{t("colOrg")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colCompanyId")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colIndustry")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colEmployees")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colGifts")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colSpend")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colRetainer")}</th>
                <th className="px-4 py-3 text-start font-medium">{t("colStatus")}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visible.map((org) => (
                <tr key={org.id} className="border-b border-border/50 last:border-0">
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setDetailId(org.id)}
                      className="font-medium text-black hover:underline"
                    >
                      {org.tradeName || org.legalName}
                    </button>
                    <span className="block text-[13px] text-muted-foreground">
                      {org.contactEmail}
                    </span>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">{org.companyId}</td>
                  <td className="px-4 py-3 text-muted-foreground">{org.industry ?? "—"}</td>
                  <td className="px-4 py-3 tabular-nums text-black">{org.employees}</td>
                  <td className="px-4 py-3 tabular-nums text-black">{org.giftsSent}</td>
                  <td className="px-4 py-3 tabular-nums text-black">₪{org.totalSpent}</td>
                  <td className="px-4 py-3 tabular-nums text-black">{org.activePlans}</td>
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
