"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, useRouter } from "next/navigation";
import { ArrowRight, Plus, Ban, ShieldCheck, KeyRound, Mail, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { BookingLifecycleBadge } from "@/components/shared/booking-lifecycle-badge";
import { deriveLifecycleLabel, type LifecycleLabel } from "@/lib/bookings/lifecycle";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { TAXONOMY_NAME_COLUMNS, localisedNameMap } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import {
  addCreditToPatient,
  sendPatientPasswordReset,
  setPatientBlocked,
  setPatientPassword,
  updatePatientIdentity,
} from "./actions";
import { PackageFamilyCard } from "./package-family-card";

interface PatientDetail {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  isBlocked: boolean;
}

interface PatientBooking {
  id: string;
  practitionerName: string;
  domain: string;
  scheduledDate: string;
  status: string;
  /** Expired, late cancellation, cancelled by the therapist, no-show… */
  lifecycle: LifecycleLabel | null;
  price: number;
}

export default function AdminPatientDetailPage() {
  const t = useTranslations("admin.patients");
  const tc = useTranslations("common");
  const locale = useLocale() as Locale;
  const dateLocale = locale === "he" ? "he-IL" : "en-GB";
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  // Modals + busy state for admin actions
  const [showCreditModal, setShowCreditModal] = useState(false);
  const [creditAmount, setCreditAmount] = useState("");
  const [isAddingCredit, setIsAddingCredit] = useState(false);
  const [showBlockConfirm, setShowBlockConfirm] = useState(false);
  const [isTogglingBlock, setIsTogglingBlock] = useState(false);
  // Admin requirements 2026-09 — account management.
  const tPanel = useTranslations("adminPanel.patients");
  const [accountDialog, setAccountDialog] = useState<"password" | "identity" | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [identity, setIdentity] = useState({ fullName: "", email: "" });
  const [isAccountBusy, setIsAccountBusy] = useState(false);

  const runAccountAction = async (
    action: () => Promise<{ success: boolean; error?: string }>,
    successMessage: string
  ) => {
    setIsAccountBusy(true);
    const result = await action();
    setIsAccountBusy(false);
    if (result.success) {
      toast.success(successMessage);
      setAccountDialog(null);
      setNewPassword("");
      void refetch();
    } else {
      toast.error(result.error ?? tc("error"));
    }
  };

  const { data, isLoading, isError, refetch } = useQuery({
    // Treatment-type names in the history table are resolved per locale, so the
    // cache entry belongs to the locale it was fetched in.
    queryKey: ["admin-patient-detail", id, locale],
    queryFn: async (): Promise<{ patient: PatientDetail; bookings: PatientBooking[]; creditBalance: number } | null> => {
      const supabase = createClient();

      const { data: user } = await supabase.from("users").select("id, full_name, email, created_at, is_blocked").eq("id", id).single();
      if (!user) return null;

      const patient: PatientDetail = {
        id: user.id,
        name: user.full_name,
        email: user.email,
        createdAt: user.created_at,
        isBlocked: user.is_blocked ?? false,
      };

      // Fetch bookings
      const { data: bks } = await supabase
        .from("bookings")
        .select(
          "id, scheduled_date, status, price_at_booking, domain_id, expired_at, late_canceled_at, practitioner_canceled_at, outcome_report, outcome_review_status, practitioner_profiles!inner(users!inner(full_name))"
        )
        .eq("patient_id", id)
        .order("scheduled_date", { ascending: false });

      const domainIds = [...new Set((bks ?? []).map((b: Record<string, unknown>) => b.domain_id as string).filter(Boolean))];
      let domainMap = new Map<string, string>();
      if (domainIds.length > 0) {
        const { data: doms } = await supabase.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS).in("id", domainIds);
        domainMap = localisedNameMap(doms ?? [], locale);
      }

      const bookings: PatientBooking[] = (bks ?? []).map((b: Record<string, unknown>) => {
        const profile = b.practitioner_profiles as unknown as { users: { full_name: string } };
        return {
          id: b.id as string,
          practitionerName: profile?.users?.full_name ?? "",
          domain: domainMap.get(b.domain_id as string) ?? "",
          scheduledDate: b.scheduled_date as string,
          status: b.status as string,
          lifecycle: deriveLifecycleLabel({
            expiredAt: b.expired_at as string | null,
            lateCanceledAt: b.late_canceled_at as string | null,
            practitionerCanceledAt: b.practitioner_canceled_at as string | null,
            outcomeReport: b.outcome_report as string | null,
            outcomeReviewStatus: b.outcome_review_status as string | null,
          }),
          price: Number(b.price_at_booking || 0),
        };
      });

      // Fetch credits
      // `*` so `expires_at` is read once its migration has run. A business
      // benefit past its two-year date (2026-10-20) no longer counts.
      const { data: credits } = await supabase.from("credits").select("*").eq("patient_id", id).eq("status", "active");
      const now = Date.now();
      const creditBalance = (credits ?? [])
        .filter((c: { expires_at?: string | null }) => !c.expires_at || new Date(c.expires_at).getTime() > now)
        .reduce((sum: number, c: { amount: string }) => sum + Number(c.amount || 0), 0);

      return { patient, bookings, creditBalance };
    },
  });

  const patient = data?.patient ?? null;
  const bookings = data?.bookings ?? [];
  const creditBalance = data?.creditBalance ?? 0;

  const handleAddCredit = async () => {
    if (!patient) return;
    const amount = Number(creditAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error(t("invalidAmount"));
      return;
    }
    setIsAddingCredit(true);
    const result = await addCreditToPatient(patient.id, amount);
    setIsAddingCredit(false);
    if (result.success) {
      toast.success(t("creditAdded", { amount }));
      setCreditAmount("");
      setShowCreditModal(false);
      void refetch();
    } else {
      toast.error(result.error ?? tc("error"));
    }
  };

  const handleToggleBlock = async () => {
    if (!patient) return;
    setIsTogglingBlock(true);
    const result = await setPatientBlocked(patient.id, !patient.isBlocked);
    setIsTogglingBlock(false);
    if (result.success) {
      toast.success(patient.isBlocked ? t("patientUnblocked") : t("patientBlocked"));
      setShowBlockConfirm(false);
      void refetch();
    } else {
      toast.error(result.error ?? tc("error"));
    }
  };

  if (isLoading) return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  if (isError)
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("detailLoadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
      </div>
    );
  if (!patient) return <div className="flex min-h-[60vh] items-center justify-center text-muted-foreground">{t("notFound")}</div>;

  return (
    <div>
      <button onClick={() => router.push("/admin/patients")} className="flex items-center gap-2 text-muted-foreground hover:text-black mb-6">
        <ArrowRight className="size-4" /> {t("backToList")}
      </button>

      <div className="flex flex-col lg:flex-row gap-8">
        {/* Patient info */}
        <div className="flex-1">
          <div className="rounded-[12px] border border-border bg-white p-6 mb-6">
            <div className="flex items-center justify-between mb-6">
              <h1 className="text-[24px] font-bold text-black">{patient.name}</h1>
              {patient.isBlocked && (
                <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 text-destructive text-[12px] font-medium px-3 py-1">
                  <Ban className="size-3" /> {t("blockedBadge")}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <FormField label={t("labelEmail")} htmlFor="email">
                <div className="h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 flex items-center text-[14px]">{patient.email}</div>
              </FormField>
              <FormField label={t("labelJoinDate")} htmlFor="date">
                <div className="h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 flex items-center text-[14px]">{new Date(patient.createdAt).toLocaleDateString(dateLocale)}</div>
              </FormField>
            </div>
          </div>

          {/* Treatment history */}
          <div className="rounded-[12px] border border-border bg-white p-6">
            <h2 className="text-[20px] font-semibold text-black mb-4">{t("historyTitle")}</h2>
            {bookings.length === 0 ? (
              <p className="text-muted-foreground text-[14px]">{t("noSessions")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[14px]">
                  <thead><tr className="border-b border-border text-[13px] text-muted-foreground">
                    <th className="text-right py-3 px-4 font-medium">{t("colPractitioner")}</th>
                    <th className="text-right py-3 px-4 font-medium">{t("colSessionType")}</th>
                    <th className="text-right py-3 px-4 font-medium">{t("colDate")}</th>
                    <th className="text-right py-3 px-4 font-medium">{t("colStatus")}</th>
                    <th className="text-right py-3 px-4 font-medium">{t("colAmount")}</th>
                  </tr></thead>
                  <tbody>
                    {bookings.map((b) => (
                      <tr key={b.id} className="border-b border-border/50 last:border-0">
                        <td className="py-3 px-4 text-black">{b.practitionerName}</td>
                        <td className="py-3 px-4 text-muted-foreground">{b.domain}</td>
                        <td className="py-3 px-4 text-black">{b.scheduledDate}</td>
                        <td className="py-3 px-4">
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={b.status as "requested" | "confirmed" | "completed" | "canceled" | "declined"} />
                            <BookingLifecycleBadge label={b.lifecycle} />
                          </span>
                        </td>
                        <td className="py-3 px-4 text-black">₪{b.price}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Credits sidebar */}
        <div className="w-full lg:w-[300px] shrink-0">
          <div className="rounded-[12px] border border-border bg-white p-6">
            <h2 className="text-[18px] font-semibold text-black mb-4">{t("creditBalanceTitle")}</h2>
            <p className="text-[36px] font-bold text-primary">₪{creditBalance}</p>
            <p className="text-[14px] text-muted-foreground mt-1">{t("creditBalanceNote")}</p>
            <Button
              type="button"
              onClick={() => setShowCreditModal(true)}
              className="w-full mt-4 bg-accent text-black gap-2"
            >
              <Plus className="size-4" />
              {t("addCredit")}
            </Button>
          </div>

          <div className="rounded-[12px] border border-border bg-white p-6 mt-4">
            <h2 className="text-[18px] font-semibold text-black mb-2">{t("statsTitle")}</h2>
            <div className="flex flex-col gap-2 text-[14px]">
              <div className="flex justify-between"><span className="text-muted-foreground">{t("statTotalSessions")}</span><span className="text-black font-medium">{bookings.length}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">{t("statCompleted")}</span><span className="text-black font-medium">{bookings.filter((b) => b.status === "completed").length}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">{t("statCanceled")}</span><span className="text-black font-medium">{bookings.filter((b) => b.status === "canceled").length}</span></div>
            </div>
          </div>

          {/* Terms §8.5 — family members on this patient's packages. */}
          <PackageFamilyCard patientId={patient.id} />

          {/* Admin requirements 2026-09 — account management */}
          <div className="rounded-[12px] border border-border bg-white p-6 mt-4">
            <h2 className="text-[18px] font-semibold text-black mb-3">{tPanel("accountTitle")}</h2>
            <div className="flex flex-col gap-2">
              <Button
                type="button"
                variant="secondary"
                className="w-full justify-start gap-2 bg-[#f4f7f7]"
                disabled={isAccountBusy}
                onClick={() => runAccountAction(() => sendPatientPasswordReset(patient.id), tPanel("resetSent"))}
              >
                <Mail className="size-4" />
                {tPanel("sendReset")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="w-full justify-start gap-2 bg-[#f4f7f7]"
                onClick={() => setAccountDialog("password")}
              >
                <KeyRound className="size-4" />
                {tPanel("setPassword")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="w-full justify-start gap-2 bg-[#f4f7f7]"
                onClick={() => {
                  setIdentity({ fullName: patient.name, email: patient.email });
                  setAccountDialog("identity");
                }}
              >
                <Pencil className="size-4" />
                {tPanel("editIdentity")}
              </Button>
            </div>
          </div>

          {/* Block / unblock action */}
          <div className="rounded-[12px] border border-border bg-white p-6 mt-4">
            <h2 className="text-[18px] font-semibold text-black mb-2">{t("accountStatusTitle")}</h2>
            <p className="text-[13px] text-muted-foreground mb-3">
              {patient.isBlocked
                ? t("accountBlockedNote")
                : t("accountActiveNote")}
            </p>
            <Button
              type="button"
              onClick={() => setShowBlockConfirm(true)}
              variant={patient.isBlocked ? "secondary" : "destructive"}
              className="w-full gap-2"
            >
              {patient.isBlocked ? <ShieldCheck className="size-4" /> : <Ban className="size-4" />}
              {patient.isBlocked ? t("unblockPatient") : t("blockPatient")}
            </Button>
          </div>
        </div>
      </div>

      {/* Add credit modal */}
      <Dialog open={showCreditModal} onOpenChange={setShowCreditModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("addCredit")}</DialogTitle>
          </DialogHeader>
          <FormField label={t("creditAmountLabel")} htmlFor="creditAmount">
            <Input
              id="creditAmount"
              type="number"
              min="1"
              step="1"
              value={creditAmount}
              onChange={(e) => setCreditAmount(e.target.value)}
              placeholder={t("creditAmountPlaceholder")}
              autoFocus
            />
          </FormField>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => { setShowCreditModal(false); setCreditAmount(""); }}
            >
              {tc("cancel")}
            </Button>
            <Button
              type="button"
              onClick={handleAddCredit}
              disabled={isAddingCredit || !creditAmount}
              className="bg-accent text-black"
            >
              {isAddingCredit ? <Spinner size="sm" /> : t("addCreditConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={accountDialog !== null} onOpenChange={(open) => !open && setAccountDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {accountDialog === "password" ? tPanel("setPassword") : tPanel("editIdentity")}
            </DialogTitle>
          </DialogHeader>
          {accountDialog === "password" ? (
            <FormField label={tPanel("newPassword")} htmlFor="adminNewPassword">
              <Input
                id="adminNewPassword"
                type="text"
                dir="ltr"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoFocus
              />
            </FormField>
          ) : (
            <div className="flex flex-col gap-4">
              <FormField label={tPanel("fullName")} htmlFor="adminIdentityName">
                <Input
                  id="adminIdentityName"
                  value={identity.fullName}
                  onChange={(e) => setIdentity({ ...identity, fullName: e.target.value })}
                />
              </FormField>
              <FormField label={tPanel("email")} htmlFor="adminIdentityEmail">
                <Input
                  id="adminIdentityEmail"
                  type="email"
                  dir="ltr"
                  value={identity.email}
                  onChange={(e) => setIdentity({ ...identity, email: e.target.value })}
                />
              </FormField>
              <p className="text-[13px] text-muted-foreground">{tPanel("emailChangeNote")}</p>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setAccountDialog(null)}>
              {tc("cancel")}
            </Button>
            <Button
              type="button"
              className="bg-accent text-black"
              disabled={isAccountBusy || (accountDialog === "password" ? newPassword.length < 8 : !identity.fullName.trim() || !identity.email.trim())}
              onClick={() =>
                accountDialog === "password"
                  ? runAccountAction(() => setPatientPassword(patient.id, newPassword), tPanel("passwordSet"))
                  : runAccountAction(() => updatePatientIdentity(patient.id, identity), tPanel("identityUpdated"))
              }
            >
              {isAccountBusy ? <Spinner size="sm" /> : tc("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={showBlockConfirm}
        onOpenChange={setShowBlockConfirm}
        title={patient.isBlocked ? t("unblockPatient") : t("blockPatient")}
        description={
          patient.isBlocked
            ? t("unblockConfirmDescription", { name: patient.name })
            : t("blockConfirmDescription", { name: patient.name })
        }
        confirmLabel={
          isTogglingBlock
            ? t("updating")
            : patient.isBlocked
              ? t("unblockPatient")
              : t("blockConfirmLabel")
        }
        onConfirm={handleToggleBlock}
        destructive={!patient.isBlocked}
      />
    </div>
  );
}
