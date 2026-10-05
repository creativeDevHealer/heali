"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, UserMinus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { usePackageCatalogue } from "@/lib/queries/packages";
import { fetchPackageScopeOptions } from "@/app/(public)/packages/actions";
import { ScopeSelect, useScopeLabel } from "@/app/(public)/packages/scope-select";
import { MAX_FAMILY_MEMBERS, conversionOutcome } from "@/lib/packages/rules";
import type { CancellationTarget } from "@/lib/packages/cancellation";
import {
  addFamilyMember,
  convertPackage,
  previewPackageCancellation,
  requestPackageCancellation,
  revokeFamilyMember,
  type WalletOwnedPackage,
  type WalletPackagesData,
} from "./package-actions";

/** The wallet's packages query — names are localised server-side, hence the locale. */
export const walletPackagesKey = (locale: string) => ["wallet-packages", locale] as const;

/** Every date and amount in the wallet follows the active UI language. */
export function formatWalletDate(iso: string, locale: string) {
  return new Date(iso).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function formatShekels(amount: number, locale: string) {
  return `₪${amount.toLocaleString(locale === "he" ? "he-IL" : "en-GB", { maximumFractionDigits: 2 })}`;
}

/**
 * Apply an optimistic change to the wallet's packages and hand back what to
 * restore if the server says no.
 */
async function patchPackages(
  queryClient: QueryClient,
  key: readonly unknown[],
  patch: (data: WalletPackagesData) => WalletPackagesData
) {
  await queryClient.cancelQueries({ queryKey: key });
  const previous = queryClient.getQueryData<WalletPackagesData>(key);
  if (previous) queryClient.setQueryData<WalletPackagesData>(key, patch(previous));
  return { previous };
}

function restore(
  queryClient: QueryClient,
  key: readonly unknown[],
  context: { previous?: WalletPackagesData } | undefined
) {
  if (context?.previous) queryClient.setQueryData(key, context.previous);
}

// ── Conversion — client notes 2026-09-28 §3 ───────────────────────────────

/**
 * Convert what is left in a package into another catalogue package. The first
 * step picks the target (and, for a "customer chooses" target, its field, as
 * checkout does); the second previews the result — computed with the same
 * rule the server applies — and is the one confirm.
 */
export function ConvertPackageDialog({
  pkg,
  onClose,
}: {
  pkg: WalletOwnedPackage;
  onClose: () => void;
}) {
  const t = useTranslations("packagesPlus");
  const tPackages = useTranslations("packages");
  const tc = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const key = walletPackagesKey(locale);

  const [targetId, setTargetId] = useState("");
  const [scope, setScope] = useState("");
  const [step, setStep] = useState<"choose" | "confirm">("choose");

  const { data: catalogue = [], isLoading } = usePackageCatalogue();
  // The package it came from can't be the target, and a free package would
  // turn any value into infinite sessions.
  const targets = useMemo(
    () => catalogue.filter((c) => c.id !== pkg.catalogueId && c.pricePerTreatment > 0),
    [catalogue, pkg.catalogueId]
  );
  const target = targets.find((c) => c.id === targetId) ?? null;

  const { data: scopeOptions = [] } = useQuery({
    queryKey: ["package-scope-options", locale],
    queryFn: () => fetchPackageScopeOptions(),
    enabled: Boolean(target?.buyerChoosesScope),
    staleTime: 5 * 60 * 1000,
  });
  const scopeLabel = useScopeLabel(scope, scopeOptions);

  const outcome = target
    ? conversionOutcome(pkg.remainingSessions, pkg.pricePerSession, target.pricePerTreatment)
    : null;
  const ready = Boolean(target && outcome && outcome.sessions >= 1 && (!target.buyerChoosesScope || scope));

  const { mutate: convert, isPending } = useMutation({
    mutationFn: () => convertPackage(pkg.id, targetId, target?.buyerChoosesScope ? scope : undefined),
    // The old package empties and the new one appears the moment they confirm.
    onMutate: () =>
      patchPackages(queryClient, key, (data) => ({
        ...data,
        owned: [
          {
            ...pkg,
            id: `converting-${pkg.id}`,
            catalogueId: target?.id ?? null,
            packageName: target?.name ?? "",
            remainingSessions: outcome?.sessions ?? 0,
            totalSessions: outcome?.sessions ?? 0,
            pricePerSession: target?.pricePerTreatment ?? 0,
            scopeLabel: target?.buyerChoosesScope ? scopeLabel : pkg.scopeLabel,
            source: "conversion",
            // Assigned by the database once the conversion lands.
            orderNumber: "",
            createdAt: new Date().toISOString(),
            convertedToName: null,
            convertedFromName: pkg.packageName,
            usage: [],
          },
          ...data.owned.map((p) =>
            p.id === pkg.id
              ? { ...p, remainingSessions: 0, convertedToName: target?.name ?? "", members: [] }
              : p
          ),
        ],
      })),
    onSuccess: (result, _vars, context) => {
      if (!result.success) {
        restore(queryClient, key, context);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(t("convertDone"));
      onClose();
      // The new row's real id, the ledger and any leftover credit.
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: ["wallet"] });
    },
    onError: (_error, _vars, context) => {
      restore(queryClient, key, context);
      toast.error(tc("error"));
    },
  });

  return (
    <Dialog open onOpenChange={(next) => !next && !isPending && onClose()}>
      <DialogContent className="max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{t("convertTitle", { name: pkg.packageName })}</DialogTitle>
        </DialogHeader>

        {step === "choose" ? (
          <div className="flex flex-col gap-4">
            <p className="text-[14px] text-muted-foreground">
              {t("convertIntro", {
                count: pkg.remainingSessions,
                value: formatShekels(pkg.remainingSessions * pkg.pricePerSession, locale),
              })}
            </p>

            {isLoading ? (
              <div className="flex justify-center py-6">
                <Spinner />
              </div>
            ) : targets.length === 0 ? (
              <p className="text-[14px] text-muted-foreground">{t("convertNoTargets")}</p>
            ) : (
              <div role="radiogroup" className="flex max-h-[320px] flex-col gap-2 overflow-y-auto">
                {targets.map((c) => {
                  const preview = conversionOutcome(
                    pkg.remainingSessions,
                    pkg.pricePerSession,
                    c.pricePerTreatment
                  );
                  const selected = c.id === targetId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={preview.sessions < 1}
                      onClick={() => {
                        setTargetId(c.id);
                        setScope("");
                      }}
                      className={cn(
                        "flex items-center justify-between gap-3 rounded-[12px] border p-3 text-start transition-colors disabled:opacity-50",
                        selected ? "border-primary bg-primary/5" : "border-border-input bg-white hover:border-primary"
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[15px] font-medium text-black">{c.name}</span>
                        <span className="block text-[13px] text-muted-foreground">
                          {formatShekels(c.pricePerTreatment, locale)} {tPackages("perTreatment")}
                        </span>
                      </span>
                      <span className="shrink-0 text-[14px] font-semibold tabular-nums text-primary">
                        {preview.sessions < 1
                          ? t("convertTooLittle")
                          : t("convertSessionsPreview", { count: preview.sessions })}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {target?.buyerChoosesScope && (
              <FormField label={tPackages("scopeLabel")} htmlFor={`convert-scope-${pkg.id}`} required>
                <ScopeSelect
                  id={`convert-scope-${pkg.id}`}
                  value={scope}
                  onChange={setScope}
                  options={scopeOptions}
                />
              </FormField>
            )}

            <div className="flex gap-3">
              <Button disabled={!ready} onClick={() => setStep("confirm")}>
                {t("convertContinue")}
              </Button>
              <Button variant="secondary" className="bg-[#f4f7f7]" onClick={onClose}>
                {tc("cancel")}
              </Button>
            </div>
          </div>
        ) : (
          /* The one confirm step: exactly what will happen, then do it. */
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2 rounded-[12px] bg-[#f4f7f7] p-4 text-[15px] text-foreground">
              <p>
                {t("convertSummaryFrom", {
                  count: pkg.remainingSessions,
                  name: pkg.packageName,
                  value: formatShekels(outcome?.value ?? 0, locale),
                })}
              </p>
              <p className="font-semibold">
                {t("convertSummaryTo", {
                  count: outcome?.sessions ?? 0,
                  name: target?.name ?? "",
                })}
                {scopeLabel && target?.buyerChoosesScope ? ` · ${scopeLabel}` : ""}
              </p>
              {outcome && outcome.credit > 0 && (
                <p>{t("convertSummaryCredit", { amount: formatShekels(outcome.credit, locale) })}</p>
              )}
            </div>
            <p className="text-[13px] text-muted-foreground">{t("convertFinePrint")}</p>
            {pkg.members.length > 0 && (
              <p className="text-[13px] text-muted-foreground">{t("convertMembersMove")}</p>
            )}
            <div className="flex gap-3">
              <Button disabled={isPending} onClick={() => convert()}>
                {isPending ? <Spinner size="sm" className="border-white/30 border-t-white" /> : t("convertConfirm")}
              </Button>
              <Button
                variant="secondary"
                className="bg-[#f4f7f7]"
                disabled={isPending}
                onClick={() => setStep("choose")}
              >
                {tc("back")}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── Family members — Terms §8.5, Privacy §2.2 and §17 ─────────────────────

/**
 * Who may use this package besides the holder, and who used which session.
 * Adding someone mails them; they see the package once they sign in with that
 * address.
 */
export function FamilyMembersDialog({
  pkg,
  onClose,
}: {
  pkg: WalletOwnedPackage;
  onClose: () => void;
}) {
  const t = useTranslations("packagesPlus");
  const tc = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const key = walletPackagesKey(locale);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);

  const withMembers = (data: WalletPackagesData, members: (p: WalletOwnedPackage) => WalletOwnedPackage["members"]) => ({
    ...data,
    owned: data.owned.map((p) => (p.id === pkg.id ? { ...p, members: members(p) } : p)),
  });

  const { mutate: add, isPending: isAdding } = useMutation({
    mutationFn: (input: { name: string; email: string; consent: boolean; tempId: string }) =>
      addFamilyMember({
        patientPackageId: pkg.id,
        name: input.name,
        email: input.email,
        consent: input.consent,
      }),
    onMutate: (input) =>
      patchPackages(queryClient, key, (data) =>
        withMembers(data, (p) => [
          ...p.members,
          {
            id: input.tempId,
            name: input.name.trim(),
            email: input.email.trim().toLowerCase(),
            createdAt: new Date().toISOString(),
          },
        ])
      ),
    onSuccess: (result, input, context) => {
      if (!result.success || !result.member) {
        restore(queryClient, key, context);
        toast.error(result.error ?? tc("error"));
        return;
      }
      // Swap the placeholder for the stored row.
      const member = result.member;
      queryClient.setQueryData<WalletPackagesData>(key, (data) =>
        data ? withMembers(data, (p) => p.members.map((m) => (m.id === input.tempId ? member : m))) : data
      );
      toast.success(t("familyAdded", { name: member.name }));
      setName("");
      setEmail("");
      setConsent(false);
    },
    onError: (_error, _input, context) => {
      restore(queryClient, key, context);
      toast.error(tc("error"));
    },
  });

  const { mutate: revoke, variables: revoking, isPending: isRevoking } = useMutation({
    mutationFn: (memberId: string) => revokeFamilyMember(memberId),
    onMutate: (memberId) =>
      patchPackages(queryClient, key, (data) =>
        withMembers(data, (p) => p.members.filter((m) => m.id !== memberId))
      ),
    onSuccess: (result, _memberId, context) => {
      if (!result.success) {
        restore(queryClient, key, context);
        toast.error(result.error ?? tc("error"));
      } else toast.success(t("familyRevoked"));
    },
    onError: (_error, _memberId, context) => {
      restore(queryClient, key, context);
      toast.error(tc("error"));
    },
  });

  const atLimit = pkg.members.length >= MAX_FAMILY_MEMBERS;
  const canAdd = !atLimit && !pkg.canceled && name.trim().length >= 2 && email.trim().length > 3 && consent;

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-[560px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("familyTitle", { name: pkg.packageName })}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-5">
          <p className="text-[14px] text-muted-foreground">{t("familyIntro")}</p>

          <section className="flex flex-col gap-2">
            <h3 className="text-[15px] font-semibold text-black">{t("familyListTitle")}</h3>
            {pkg.members.length === 0 ? (
              <p className="text-[14px] text-muted-foreground">{t("familyEmpty")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {pkg.members.map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center justify-between gap-3 rounded-[10px] border border-border bg-white px-3 py-2"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] text-black">{m.name}</span>
                      <span className="block truncate text-[13px] text-muted-foreground" dir="ltr">
                        {m.email}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => revoke(m.id)}
                      disabled={(isRevoking && revoking === m.id) || m.id.startsWith("temp-")}
                      className="inline-flex shrink-0 items-center gap-1 text-[13px] text-destructive hover:underline disabled:opacity-50"
                    >
                      <UserMinus className="size-4" />
                      {t("familyRevoke")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {!pkg.canceled && (
            <section className="flex flex-col gap-3 rounded-[12px] border border-border-input bg-[#f9fbfb] p-4">
              <h3 className="text-[15px] font-semibold text-black">{t("familyAddTitle")}</h3>
              {atLimit ? (
                <p className="text-[14px] text-muted-foreground">
                  {t("familyLimit", { max: MAX_FAMILY_MEMBERS })}
                </p>
              ) : (
                <>
                  <FormField label={t("familyNameLabel")} htmlFor={`family-name-${pkg.id}`} required>
                    <Input
                      id={`family-name-${pkg.id}`}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      autoComplete="off"
                    />
                  </FormField>
                  <FormField label={t("familyEmailLabel")} htmlFor={`family-email-${pkg.id}`} required>
                    <Input
                      id={`family-email-${pkg.id}`}
                      type="email"
                      dir="ltr"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      autoComplete="off"
                    />
                  </FormField>
                  <p className="text-[13px] text-muted-foreground">{t("familyEmailHint")}</p>
                  {/* Privacy §17.1 — the holder declares they may share this. */}
                  <label className="flex items-start gap-2 text-[14px] text-foreground">
                    <input
                      type="checkbox"
                      className="mt-1 size-4 shrink-0 accent-primary"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    <span>{t("familyConsent")}</span>
                  </label>
                  <div>
                    <Button
                      disabled={!canAdd || isAdding}
                      onClick={() => add({ name, email, consent, tempId: `temp-${Date.now()}` })}
                    >
                      {isAdding ? <Spinner size="sm" className="border-white/30 border-t-white" /> : t("familyAdd")}
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}

          {/* The holder sees who used which session. */}
          <section className="flex flex-col gap-2">
            <h3 className="text-[15px] font-semibold text-black">{t("usageTitle")}</h3>
            {pkg.usage.length === 0 ? (
              <p className="text-[14px] text-muted-foreground">{t("usageEmpty")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border rounded-[10px] border border-border bg-white">
                {pkg.usage.map((u) => (
                  <li key={u.bookingId} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0">
                      <span className="block text-[14px] text-black">
                        {u.usedBy === null ? t("usageYou") : u.usedBy || t("familyMemberFallback")}
                      </span>
                      <span className="block text-[13px] tabular-nums text-muted-foreground">
                        {u.scheduledDate ? formatWalletDate(u.scheduledDate, locale) : ""}
                        {u.scheduledTime ? ` · ${u.scheduledTime}` : ""}
                        {u.lateCanceled ? ` · ${t("usageLateCanceled")}` : ""}
                      </span>
                    </span>
                    <StatusBadge
                      status={u.status as "requested" | "confirmed" | "completed" | "canceled" | "declined"}
                      className="shrink-0"
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── Cancellation and refund — Terms §8.6, §9 ──────────────────────────────

/**
 * Preview what cancelling returns, and send the request to the team. Past the
 * 14 days (or for a package this flow can't refund) the preview explains why
 * and points to support instead.
 */
export function CancelPackageDialog({
  target,
  onClose,
}: {
  target: CancellationTarget;
  onClose: () => void;
}) {
  const t = useTranslations("packagesPlus");
  const tc = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const key = walletPackagesKey(locale);
  const [reason, setReason] = useState("");

  const { data: preview, isLoading, isError } = useQuery({
    queryKey: ["package-cancel-preview", target.patientPackageId ?? null, target.giftId ?? null, locale],
    queryFn: () => previewPackageCancellation(target),
    // The used sessions can change at any time; always ask afresh.
    staleTime: 0,
    gcTime: 0,
  });

  const whatsapp = (process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "").replace(/\D/g, "");

  const { mutate: submit, isPending } = useMutation({
    mutationFn: () => requestPackageCancellation(target, reason),
    // The package reads "cancellation requested" straight away.
    onMutate: () =>
      patchPackages(queryClient, key, (data) => ({
        ...data,
        owned: data.owned.map((p) =>
          p.id === target.patientPackageId ? { ...p, pendingCancellation: true } : p
        ),
        sentGifts: data.sentGifts.map((g) =>
          g.id === target.giftId ? { ...g, pendingCancellation: true } : g
        ),
      })),
    onSuccess: (result, _vars, context) => {
      if (!result.success) {
        restore(queryClient, key, context);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(t("cancelRequested"));
      onClose();
    },
    onError: (_error, _vars, context) => {
      restore(queryClient, key, context);
      toast.error(tc("error"));
    },
  });

  return (
    <Dialog open onOpenChange={(next) => !next && !isPending && onClose()}>
      <DialogContent className="max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{t("cancelTitle")}</DialogTitle>
        </DialogHeader>

        {isLoading ? (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        ) : isError || !preview ? (
          <p className="text-[14px] text-muted-foreground">{t("cancelPreviewError")}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-[15px] font-medium text-black">{preview.packageName}</p>

            {preview.block === "notFound" || preview.block === "notAllowed" ? null : (
              <dl className="flex flex-col gap-1.5 rounded-[12px] bg-[#f4f7f7] p-4 text-[14px]">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">{t("cancelPaid")}</dt>
                  <dd className="tabular-nums text-black">{formatShekels(preview.amountPaid, locale)}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted-foreground">
                    {t("cancelUsed", { count: preview.usedSessions })}
                  </dt>
                  <dd className="tabular-nums text-black">
                    {preview.usedValue > 0 ? `−${formatShekels(preview.usedValue, locale)}` : formatShekels(0, locale)}
                  </dd>
                </div>
                {preview.fee > 0 && (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">{t("cancelFee")}</dt>
                    <dd className="tabular-nums text-black">−{formatShekels(preview.fee, locale)}</dd>
                  </div>
                )}
                <div className="mt-1 flex items-center justify-between gap-3 border-t border-border pt-2 font-semibold">
                  <dt className="text-black">{t("cancelRefund")}</dt>
                  <dd className="tabular-nums text-primary">{formatShekels(preview.refund, locale)}</dd>
                </div>
              </dl>
            )}

            {preview.usedSessions > 0 && !preview.block && (
              <p className="text-[13px] text-muted-foreground">{t("cancelUsedRule")}</p>
            )}
            {preview.purchasedAt && preview.deadline && !preview.block && (
              <p className="text-[13px] text-muted-foreground">
                {t("cancelDeadline", {
                  purchased: formatWalletDate(preview.purchasedAt, locale),
                  deadline: formatWalletDate(preview.deadline, locale),
                })}
              </p>
            )}

            {preview.block ? (
              <div className="flex flex-col gap-3 rounded-[12px] border border-[#FFE3A3] bg-[#FFF8E6] p-4">
                <p className="text-[14px] text-[#9A6700]">{preview.blockMessage}</p>
                {whatsapp &&
                  ["windowClosed", "converted", "support"].includes(preview.block) && (
                    <a
                      href={`https://wa.me/${whatsapp}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[14px] font-medium text-primary hover:underline"
                    >
                      {t("contactSupport")}
                      <ArrowLeft className="size-4 ltr:rotate-180" />
                    </a>
                  )}
              </div>
            ) : (
              <>
                <p className="text-[14px] text-foreground">
                  {preview.payerName
                    ? t("cancelRefundToPayer", { name: preview.payerName })
                    : t("cancelRefundToYou")}
                </p>
                <p className="text-[13px] text-muted-foreground">{t("cancelEffect")}</p>
                <FormField label={t("cancelReasonLabel")} htmlFor="packageCancelReason">
                  <textarea
                    id="packageCancelReason"
                    value={reason}
                    maxLength={1000}
                    onChange={(e) => setReason(e.target.value)}
                    rows={3}
                    className="w-full resize-none rounded-[10px] border border-border-input bg-white p-3 text-[14px]"
                  />
                </FormField>
              </>
            )}

            <div className="flex gap-3">
              {!preview.block && (
                <Button
                  disabled={isPending}
                  onClick={() => submit()}
                  className="bg-destructive text-white hover:bg-destructive/90"
                >
                  {isPending ? <Spinner size="sm" className="border-white/30 border-t-white" /> : t("cancelSubmit")}
                </Button>
              )}
              <Button variant="secondary" className="bg-[#f4f7f7]" disabled={isPending} onClick={onClose}>
                {tc("close")}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
