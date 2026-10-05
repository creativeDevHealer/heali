"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { ThreeDotsMenu } from "@/components/shared/three-dots-menu";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import {
  fetchAllPractitioners,
  fetchPractitionerDeletionCheck,
  setPractitionerSuspended,
  deletePractitioner,
  type AdminPractitioner,
} from "./actions";
import {
  approvePractitionerAudited,
  rejectPractitionerAudited,
  setPractitionerRemovedAudited,
} from "./audited-actions";

const STATUS_TABS = [
  { key: "all", labelKey: "tabAll" },
  { key: "submitted", labelKey: "tabPending" },
  { key: "approved", labelKey: "tabApproved" },
  { key: "rejected", labelKey: "tabRejected" },
] as const;

const PENDING_STATUSES = ["submitted", "pending_approval"];

/** A server action's `{ success: false }` becomes a thrown error for onError. */
async function unwrap<T extends { success: boolean; error?: string }>(promise: Promise<T>): Promise<T> {
  const result = await promise;
  if (!result.success) throw new Error(result.error);
  return result;
}

export default function AdminPractitionersPage() {
  const t = useTranslations("admin.practitioners");
  const tPanel = useTranslations("adminPanel.practitioners");
  const tPlus = useTranslations("contentPlus.practitioners");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const dateLocale = locale === "he" ? "he-IL" : "en-GB";
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [rejectTarget, setRejectTarget] = useState<AdminPractitioner | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [removeTarget, setRemoveTarget] = useState<AdminPractitioner | null>(null);
  const [suspendTarget, setSuspendTarget] = useState<AdminPractitioner | null>(null);
  const [suspendReason, setSuspendReason] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<AdminPractitioner | null>(null);

  const queryKey = ["admin-practitioners", statusFilter] as const;
  const { data: practitioners, isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => fetchAllPractitioners(statusFilter),
  });

  // Asked when the delete dialog opens, so it can say why deletion is blocked
  // before the admin confirms — not after.
  const deletionCheck = useQuery({
    queryKey: ["admin-practitioner-deletion-check", deleteTarget?.id],
    queryFn: () => fetchPractitionerDeletionCheck(deleteTarget!.id),
    enabled: Boolean(deleteTarget),
    staleTime: 0,
  });

  // ── Optimistic cache helpers ─────────────────────────────────────────────
  const patchList = async (patch: (list: AdminPractitioner[]) => AdminPractitioner[]) => {
    await queryClient.cancelQueries({ queryKey });
    const previous = queryClient.getQueryData<AdminPractitioner[]>(queryKey);
    queryClient.setQueryData<AdminPractitioner[]>(queryKey, (old) => (old ? patch(old) : old));
    return { previous, key: queryKey };
  };
  const patchOne = (id: string, patch: Partial<AdminPractitioner>) =>
    patchList((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const onFailure = (err: unknown, _vars: unknown, ctx?: { previous?: AdminPractitioner[]; key: readonly unknown[] }) => {
    if (ctx) queryClient.setQueryData(ctx.key, ctx.previous);
    toast.error(err instanceof Error && err.message ? err.message : tCommon("error"));
  };
  /**
   * A status change moves the therapist between the status tabs, and the
   * detail page shows the same fields — mark those stale; this list is current.
   */
  const touchOtherViews = (id: string) => {
    void queryClient.invalidateQueries({
      queryKey: ["admin-practitioners"],
      predicate: (q) => q.queryKey[1] !== statusFilter,
    });
    void queryClient.invalidateQueries({ queryKey: ["admin-practitioner", id] });
  };

  const approve = useMutation({
    mutationFn: (p: AdminPractitioner) => unwrap(approvePractitionerAudited(p.id)),
    onMutate: (p) => patchOne(p.id, { status: "approved" }),
    onError: onFailure,
    onSuccess: (_r, p) => {
      toast.success(t("approveSuccess"));
      touchOtherViews(p.id);
    },
  });

  const reject = useMutation({
    mutationFn: ({ p, reason }: { p: AdminPractitioner; reason: string }) =>
      unwrap(rejectPractitionerAudited(p.id, reason)),
    onMutate: ({ p }) => {
      setRejectTarget(null);
      setRejectReason("");
      return patchOne(p.id, { status: "rejected", isPubliclyVisible: false });
    },
    onError: onFailure,
    onSuccess: (_r, { p }) => {
      toast.success(t("rejectSuccess"));
      touchOtherViews(p.id);
    },
  });

  const removeToggle = useMutation({
    mutationFn: (p: AdminPractitioner) => unwrap(setPractitionerRemovedAudited(p.id, !p.isRemoved)),
    onMutate: (p) => {
      setRemoveTarget(null);
      return patchOne(p.id, { isRemoved: !p.isRemoved });
    },
    onError: onFailure,
    onSuccess: (_r, p) => {
      toast.success(p.isRemoved ? tPanel("restoredToast") : tPanel("removedToast"));
      touchOtherViews(p.id);
    },
  });

  const suspendToggle = useMutation({
    mutationFn: ({ p, reason }: { p: AdminPractitioner; reason: string }) =>
      unwrap(setPractitionerSuspended(p.id, !p.isSuspended, reason)),
    onMutate: ({ p }) => {
      setSuspendTarget(null);
      setSuspendReason("");
      return patchOne(p.id, {
        isSuspended: !p.isSuspended,
        ...(p.isSuspended ? {} : { isPubliclyVisible: false }),
      });
    },
    onError: onFailure,
    onSuccess: (_r, { p }) => {
      toast.success(p.isSuspended ? tPlus("unsuspendedToast") : tPlus("suspendedToast"));
      touchOtherViews(p.id);
      // Lifting a suspension may republish; the list re-reads whether it did.
      if (p.isSuspended) void queryClient.invalidateQueries({ queryKey });
    },
  });

  const remove = useMutation({
    mutationFn: (p: AdminPractitioner) => unwrap(deletePractitioner(p.id)),
    onMutate: (p) => {
      setDeleteTarget(null);
      return patchList((list) => list.filter((x) => x.id !== p.id));
    },
    onError: onFailure,
    onSuccess: (_r, p) => {
      toast.success(tPlus("deletedToast"));
      touchOtherViews(p.id);
    },
  });

  const needle = search.trim().toLowerCase();
  const filtered = (practitioners ?? []).filter(
    (p) =>
      !needle ||
      p.name.toLowerCase().includes(needle) ||
      p.email.toLowerCase().includes(needle) ||
      p.city.toLowerCase().includes(needle)
  );

  /** Figma §27.1 — the row menu, by the therapist's state. */
  const menuFor = (p: AdminPractitioner) => {
    const isPending = PENDING_STATUSES.includes(p.status);
    return [
      ...(isPending
        ? [
            { label: t("approvePractitioner"), onClick: () => approve.mutate(p) },
            { label: t("rejectPractitioner"), onClick: () => setRejectTarget(p), destructive: true },
            { label: tPanel("view"), onClick: () => router.push(`/admin/practitioners/${p.id}`) },
          ]
        : [
            // The detail page is where every field is edited (T80).
            { label: t("editDetails"), onClick: () => router.push(`/admin/practitioners/${p.id}`) },
            ...(p.isPubliclyVisible
              ? [{ label: tPlus("viewPublicProfile"), onClick: () => window.open(`/practitioners/${p.id}`, "_blank", "noopener") }]
              : []),
            ...(p.status === "approved"
              ? [{ label: t("rejectPractitioner"), onClick: () => setRejectTarget(p), destructive: true }]
              : []),
          ]),
      // Agreement §18.2 — only meaningful for a therapist who could be public.
      ...(p.isSuspended
        ? [{ label: tPlus("unsuspend"), onClick: () => setSuspendTarget(p) }]
        : p.status === "approved"
          ? [{ label: tPlus("suspend"), onClick: () => setSuspendTarget(p), destructive: true }]
          : []),
      p.isRemoved
        ? { label: tPanel("restore"), onClick: () => setRemoveTarget(p) }
        : { label: tPanel("remove"), onClick: () => setRemoveTarget(p), destructive: true },
      { label: tPlus("delete"), onClick: () => setDeleteTarget(p), destructive: true },
    ];
  };

  const check = deletionCheck.data;
  const deleteBlocked = Boolean(check && !check.canDelete);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] md:text-[36px] font-bold text-black">{t("title")}</h1>
        {/* Admin requirements 2026-09 — bulk import from Excel */}
        <Link
          href="/admin/practitioners/import"
          className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-border bg-white px-4 text-[14px] text-black hover:bg-[#f4f7f7]"
        >
          <FileSpreadsheet className="size-4 text-primary" />
          {tPanel("importButton")}
        </Link>
      </div>

      {/* Status tabs */}
      <div className="flex flex-wrap gap-2 mb-4">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key)}
            aria-pressed={statusFilter === tab.key}
            className={`px-4 py-2 rounded-full text-[14px] transition-colors ${
              statusFilter === tab.key ? "bg-primary text-white" : "bg-white border border-border text-black"
            }`}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative max-w-[400px] mb-6">
        <Search className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("searchPlaceholder")} className="ps-10 h-[50px]" />
      </div>

      {isLoading ? (
        <div className="flex justify-center py-20"><Spinner /></div>
      ) : isError ? (
        <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3">
          <p className="text-[15px] text-muted-foreground">{t("listLoadError")}</p>
          <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
        </div>
      ) : (
        <div className="rounded-[12px] border border-border bg-white overflow-x-auto">
          <table className="w-full text-[14px]">
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="text-start py-3 px-4 font-medium">{t("colName")}</th>
                <th className="text-start py-3 px-4 font-medium">{t("colEmail")}</th>
                <th className="text-start py-3 px-4 font-medium">{t("colDomains")}</th>
                <th className="text-start py-3 px-4 font-medium">{t("colCity")}</th>
                <th className="text-start py-3 px-4 font-medium">{t("colStatus")}</th>
                <th className="text-start py-3 px-4 font-medium">{t("colDate")}</th>
                <th className="py-3 px-2 w-[40px]"><span className="sr-only">{tPlus("actionsColumn")}</span></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id} className="border-b border-border/50 last:border-0 cursor-pointer hover:bg-muted/5" onClick={() => router.push(`/admin/practitioners/${p.id}`)}>
                  <td className="py-3 px-4 font-medium text-primary underline">{p.name}</td>
                  <td className="py-3 px-4 text-muted-foreground">{p.email}</td>
                  <td className="py-3 px-4 text-muted-foreground">{p.domainNames.join(", ") || "—"}</td>
                  <td className="py-3 px-4 text-black">{p.city || "—"}</td>
                  <td className="py-3 px-4">
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={p.status as "draft" | "submitted" | "approved" | "rejected"} />
                      {p.isSuspended && (
                        <span className="rounded-full bg-[#fff4d6] px-2 py-0.5 text-[12px] text-[#9a6700]">
                          {tPlus("suspendedBadge")}
                        </span>
                      )}
                      {p.isRemoved && (
                        <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[12px] text-destructive">
                          {tPanel("removedBadge")}
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-muted-foreground">{new Date(p.createdAt).toLocaleDateString(dateLocale)}</td>
                  {/* The row itself navigates on click. React events bubble
                      through the menu's portal too, so without this stop the
                      menu (and every item in it) triggered that navigation
                      instead of its own action — the "menu shows nothing" bug. */}
                  <td className="py-3 px-2" onClick={(e) => e.stopPropagation()}>
                    <ThreeDotsMenu items={menuFor(p)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Reject — the reason is emailed to the therapist verbatim */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(open) => !open && setRejectTarget(null)}>
        <DialogContent showCloseButton={false}>
          <DialogHeader className="text-start sm:text-start">
            <DialogTitle>{t("rejectPractitioner")}</DialogTitle>
            <DialogDescription>{t("rejectConfirmDescription")}</DialogDescription>
          </DialogHeader>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder={t("rejectReasonPlaceholder")}
            aria-label={t("rejectionReason")}
            className="min-h-[100px]"
          />
          <DialogFooter className="sm:justify-start">
            <Button
              variant="destructive"
              disabled={reject.isPending}
              onClick={() => {
                if (!rejectTarget) return;
                if (!rejectReason.trim()) {
                  toast.error(t("rejectReasonRequired"));
                  return;
                }
                reject.mutate({ p: rejectTarget, reason: rejectReason });
              }}
            >
              {t("rejectConfirmLabel")}
            </Button>
            <Button variant="outline" onClick={() => setRejectTarget(null)}>{tCommon("cancel")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Suspend / lift suspension — Agreement §18.2 */}
      <Dialog open={Boolean(suspendTarget)} onOpenChange={(open) => !open && setSuspendTarget(null)}>
        <DialogContent showCloseButton={false}>
          {suspendTarget && (
            <>
              <DialogHeader className="text-start sm:text-start">
                <DialogTitle>
                  {suspendTarget.isSuspended
                    ? tPlus("unsuspendTitle", { name: suspendTarget.name })
                    : tPlus("suspendTitle", { name: suspendTarget.name })}
                </DialogTitle>
                <DialogDescription>
                  {suspendTarget.isSuspended ? tPlus("unsuspendBody") : tPlus("suspendBody")}
                </DialogDescription>
              </DialogHeader>
              {!suspendTarget.isSuspended && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="suspend-reason" className="text-[14px] text-black">{tPlus("suspendReasonLabel")}</label>
                  <Textarea
                    id="suspend-reason"
                    value={suspendReason}
                    onChange={(e) => setSuspendReason(e.target.value)}
                    className="min-h-[90px]"
                  />
                </div>
              )}
              <DialogFooter className="sm:justify-start">
                <Button
                  variant={suspendTarget.isSuspended ? "default" : "destructive"}
                  disabled={suspendToggle.isPending}
                  onClick={() => {
                    if (!suspendTarget.isSuspended && suspendReason.trim().length < 3) {
                      toast.error(tPlus("suspendReasonRequired"));
                      return;
                    }
                    suspendToggle.mutate({ p: suspendTarget, reason: suspendReason });
                  }}
                >
                  {suspendTarget.isSuspended ? tPlus("unsuspend") : tPlus("suspendConfirm")}
                </Button>
                <Button variant="outline" onClick={() => setSuspendTarget(null)}>{tCommon("cancel")}</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete — Figma "מחיקת מטפל"; refused while there is history to keep */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent showCloseButton={false}>
          {deleteTarget && (
            <>
              <DialogHeader className="text-start sm:text-start">
                <DialogTitle>
                  {deleteBlocked
                    ? tPlus("deleteBlockedTitle", { name: deleteTarget.name })
                    : tPlus("deleteTitle", { name: deleteTarget.name })}
                </DialogTitle>
                <DialogDescription>
                  {deleteBlocked ? tPlus("deleteBlockedBody") : tPlus("deleteBody")}
                </DialogDescription>
              </DialogHeader>
              {deletionCheck.isLoading ? (
                <div className="flex items-center gap-2 text-[14px] text-muted-foreground">
                  <Spinner size="sm" /> {tPlus("deleteChecking")}
                </div>
              ) : deletionCheck.isError ? (
                <p className="text-[14px] text-destructive">{tPlus("deleteFailed")}</p>
              ) : deleteBlocked && check ? (
                <ul className="flex list-disc flex-col gap-1 ps-5 text-[14px] text-foreground">
                  {check.activeSessions > 0 && <li>{tPlus("blockerActive", { count: check.activeSessions })}</li>}
                  {check.unpaidSessions > 0 && <li>{tPlus("blockerUnpaid", { count: check.unpaidSessions })}</li>}
                  {check.financialRecords > 0 && <li>{tPlus("blockerRecords", { count: check.financialRecords })}</li>}
                </ul>
              ) : null}
              <DialogFooter className="sm:justify-start">
                {!deleteBlocked && (
                  <Button
                    variant="destructive"
                    disabled={!check || deletionCheck.isFetching || remove.isPending}
                    onClick={() => remove.mutate(deleteTarget)}
                  >
                    {tPlus("deleteConfirm")}
                  </Button>
                )}
                <Button variant="outline" onClick={() => setDeleteTarget(null)}>{tCommon("cancel")}</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Remove / restore */}
      {removeTarget && (
        <ConfirmDialog
          open
          onOpenChange={() => setRemoveTarget(null)}
          title={removeTarget.isRemoved ? tPanel("restore") : tPanel("removeConfirmTitle")}
          description={
            removeTarget.isRemoved
              ? tPanel("restoreConfirmBody", { name: removeTarget.name })
              : tPanel("removeConfirmBody", { name: removeTarget.name })
          }
          confirmLabel={removeTarget.isRemoved ? tPanel("restore") : tPanel("remove")}
          onConfirm={() => removeToggle.mutate(removeTarget)}
          destructive={!removeTarget.isRemoved}
        />
      )}
    </div>
  );
}
