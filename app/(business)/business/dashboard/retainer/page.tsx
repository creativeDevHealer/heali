"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, CreditCard, Info, Pencil, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmployeePicker } from "@/components/business/employee-picker";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { B2B_EVENTS, trackEvent } from "@/lib/analytics/events";
import { DEFAULT_CREDIT_PRICE } from "@/lib/business/credits";
import { fetchEmployees, type EmployeeRow } from "../employees/actions";
import {
  fetchRetainerPlans,
  fetchRetainerBilling,
  createRetainerPlan,
  cancelRetainerPlan,
  removeRetainerMember,
  addRetainerMembers,
  updateRetainerPlan,
  startRetainerCardCapture,
  type RetainerPlanRow,
  type RetainerStatus,
} from "./actions";

/** Shown until the billing settings arrive — the client's minimum (2026-09-17). */
const DEFAULT_MIN_AMOUNT = 250;

/** Labels and tooltips are resolved through `t()` at render — see `labelKey`. */
const STATUS_META: Record<RetainerStatus, { labelKey: string; className: string }> = {
  active: { labelKey: "active", className: "bg-[#e0ffed] text-[#0d8a27]" },
  scheduled: { labelKey: "scheduled", className: "bg-[#e0ecff] text-[#1e40af]" },
  cancelled: { labelKey: "cancelled", className: "bg-[#f1f5f4] text-[#4a6260]" },
};

/** BCP-47 tag for the active UI language, used for every date the org sees. */
function dateLocale(locale: string) {
  return locale === "he" ? "he-IL" : "en-GB";
}

/** YYYY-MM-01 for a year and a (possibly overflowing) zero-based month. */
function isoMonth(year: number, monthIndex: number) {
  const d = new Date(Date.UTC(year, monthIndex, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function addMonths(iso: string, count: number) {
  const [y, m] = iso.split("-").map(Number);
  return isoMonth(y, m - 1 + count);
}

function monthLabel(iso: string, locale: string) {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(dateLocale(locale), {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function firstOfThisMonthISO() {
  const d = new Date();
  return isoMonth(d.getFullYear(), d.getMonth());
}

/** #42 — plans always start on the 1st, so only 1sts are offered. */
function upcomingFirsts(locale: string, count = 12) {
  const start = firstOfThisMonthISO();
  return Array.from({ length: count }, (_, i) => {
    const value = addMonths(start, i);
    return { value, label: monthLabel(value, locale) };
  });
}

/**
 * Client notes, 2026-09-17 — a plan ends in a month, not on a day. The month
 * chosen is the last one billed; what's stored is the 1st of the month after
 * it, which is where the billing job stops charging.
 */
function lastMonthOptions(firstMonth: string, locale: string, count = 36) {
  return Array.from({ length: count }, (_, i) => {
    const month = addMonths(firstMonth, i);
    return { value: addMonths(month, 1), label: monthLabel(month, locale) };
  });
}

/**
 * Months the billing job charges: every 1st from the start up to, not
 * including, the end date. An older plan whose end date isn't a 1st is billed
 * for that month too.
 */
function monthsBetween(start: string, end: string) {
  const [sy, sm] = start.split("-").map(Number);
  const [ey, em, ed] = end.split("-").map(Number);
  return (ey - sy) * 12 + (em - sm) + (ed > 1 ? 1 : 0);
}

/** A stored end date read back as the last month that is billed. */
function lastBilledMonth(endDate: string, locale: string) {
  const day = Number(endDate.split("-")[2]);
  return monthLabel(day > 1 ? endDate : addMonths(endDate, -1), locale);
}

export default function RetainerPage() {
  const t = useTranslations("business.retainer");
  const tc = useTranslations("common");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const monthOptions = useMemo(() => upcomingFirsts(locale), [locale]);

  const [showForm, setShowForm] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<RetainerPlanRow | null>(null);

  const [name, setName] = useState("");
  // Client notes 2026-10-20 — chosen in whole credits; `amount` (shekels) is derived below.
  const [creditCount, setCreditCount] = useState("");
  const [startDate, setStartDate] = useState(monthOptions[0].value);
  const [endDate, setEndDate] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const { data, isLoading } = useQuery({
    queryKey: ["org-retainers"],
    queryFn: fetchRetainerPlans,
  });
  const { data: employees = [] } = useQuery({
    queryKey: ["org-employees"],
    queryFn: fetchEmployees,
  });
  const { data: billing } = useQuery({
    queryKey: ["org-retainer-billing"],
    queryFn: fetchRetainerBilling,
  });
  const minAmount = billing?.minAmount ?? DEFAULT_MIN_AMOUNT;
  const creditPrice = billing?.creditPrice ?? DEFAULT_CREDIT_PRICE;
  const minCredits = Math.max(1, Math.round(minAmount / creditPrice));
  const amount = creditCount === "" ? "" : String(Math.floor(Number(creditCount) || 0) * creditPrice);

  // Back from CardCom's card page — say whether the card was saved.
  useEffect(() => {
    const card = new URLSearchParams(window.location.search).get("card");
    if (!card) return;
    if (card === "ok") {
      toast.success(t("card.savedToast"));
      // Client notes 2026-10-19 — for Heali Monthly the payment step is the
      // card being saved; the monthly charges themselves run server-side and
      // are counted on /admin/b2b-analytics.
      trackEvent(B2B_EVENTS.paymentCompleted, { payment_type: "monthly_card" });
    }
    else toast.error(t("card.failedToast"));
    window.history.replaceState(null, "", window.location.pathname);
  }, [t]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["org-retainers"] });

  const resetForm = () => {
    setShowForm(false);
    setShowConfirm(false);
    setName("");
    setCreditCount("");
    setEndDate("");
    setStartDate(monthOptions[0].value);
    setSelected(new Set());
  };

  const { mutate: saveCard, isPending: isStartingCard } = useMutation({
    mutationFn: () => startRetainerCardCapture(),
    onSuccess: (result) => {
      // CardCom's page saves the card and sends the organisation back here.
      if (result.success && result.url) window.location.assign(result.url);
      else toast.error(result.error ?? tc("error"));
    },
    onError: () => toast.error(tc("error")),
  });

  const { mutate: create, isPending: isCreating } = useMutation({
    mutationFn: () =>
      createRetainerPlan({
        name,
        employeeIds: [...selected],
        amountPerEmployee: Number(amount),
        startDate,
        endDate,
      }),
    onSuccess: (result) => {
      if (result.success) {
        const benefit = { benefit_type: "monthly", amount_per_employee: Number(amount) };
        trackEvent(B2B_EVENTS.benefitCreated, benefit);
        trackEvent(B2B_EVENTS.benefitAssigned, { ...benefit, employee_count: selected.size });
        toast.success(t("planActivated"));
        resetForm();
        refresh();
      } else {
        setShowConfirm(false);
        toast.error(result.error ?? tc("error"));
      }
    },
  });

  const { mutate: cancelPlan } = useMutation({
    mutationFn: (planId: string) => cancelRetainerPlan(planId),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("planCancelled"));
        refresh();
      } else toast.error(result.error ?? tc("error"));
      setCancelTarget(null);
    },
  });

  const { mutate: removeMember } = useMutation({
    mutationFn: (memberId: string) => removeRetainerMember(memberId),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("memberRemoved"));
        refresh();
      } else toast.error(result.error ?? tc("error"));
    },
  });

  const endOptions = useMemo(() => lastMonthOptions(startDate, locale), [startDate, locale]);
  const endValue = endOptions.some((o) => o.value === endDate) ? endDate : "";

  // #40 — what is charged each month, and what that comes to over the period.
  const summary = useMemo(() => {
    const value = Number(amount) || 0;
    if (!startDate || !endValue || selected.size === 0 || value <= 0) return null;
    const months = monthsBetween(startDate, endValue);
    if (months <= 0) return null;
    const monthly = selected.size * value;
    return { months, monthly, total: monthly * months };
  }, [amount, startDate, endValue, selected]);

  // #41 — every condition checked inline; the modal only opens once all pass,
  // and a plan never activates without a card to charge.
  const canActivate =
    selected.size > 0 &&
    Number(amount) >= minAmount &&
    Boolean(summary) &&
    Boolean(billing?.cardSaved);

  // #38 — the name is optional; an unnamed plan is labelled by its headcount.
  const headcountName = t("employeesSelectedName", { count: selected.size });
  const planName = name.trim() || headcountName;

  const cardStatus = !billing
    ? ""
    : billing.cardSaved
      ? billing.cardExpiry
        ? t("card.savedExpiry", { expiry: billing.cardExpiry })
        : t("card.saved")
      : billing.cardPayments
        ? t("card.missing")
        : t("card.notConnected");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-semibold text-foreground md:text-[34px]">{t("title")}</h1>
        <Button onClick={() => (showForm ? resetForm() : setShowForm(true))}>
          <Plus className="size-4" />
          {t("newPlan")}
        </Button>
      </div>

      {/* #36 — always-visible explanation */}
      <div className="flex gap-3 rounded-[12px] border border-border bg-white p-4">
        <Info className="mt-0.5 size-5 shrink-0 text-primary" />
        <p className="text-[14px] leading-relaxed text-muted-foreground">{t("intro")}</p>
      </div>

      {/* Client notes, 2026-09-17 — the card the monthly charges go to */}
      {billing && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-border bg-white p-4">
          <div className="flex items-start gap-3">
            <CreditCard className="mt-0.5 size-5 shrink-0 text-primary" />
            <div>
              <p className="text-[15px] font-medium text-foreground">{t("card.title")}</p>
              <p
                className={cn(
                  "text-[14px]",
                  billing.cardSaved ? "text-muted-foreground" : "text-[#9A6700]"
                )}
              >
                {cardStatus}
              </p>
            </div>
          </div>
          {billing.cardPayments && (
            <Button
              variant={billing.cardSaved ? "secondary" : undefined}
              className={billing.cardSaved ? "bg-[#f4f7f7]" : undefined}
              disabled={isStartingCard}
              onClick={() => saveCard()}
            >
              {isStartingCard ? <Spinner size="sm" /> : <CreditCard className="size-4" />}
              {billing.cardSaved ? t("card.replace") : t("card.add")}
            </Button>
          )}
        </div>
      )}

      {/* #37 — stat cards across active and scheduled plans; cancelled excluded */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-[14px] border border-border bg-white p-5">
          <p className="text-[32px] font-semibold tabular-nums text-foreground">
            {data?.enrolledEmployees ?? 0}
          </p>
          <p className="mt-1 text-[14px] text-muted-foreground">{t("enrolledEmployees")}</p>
        </div>
        <div className="rounded-[14px] border border-border bg-white p-5">
          <p className="text-[32px] font-semibold tabular-nums text-foreground">
            ₪{data?.totalMonthlyCost ?? 0}
          </p>
          <p className="mt-1 text-[14px] text-muted-foreground">{t("totalMonthlyCost")}</p>
        </div>
      </div>

      {showForm && (
        <div className="flex flex-col gap-5 rounded-[14px] border border-border bg-white p-5">
          <h2 className="text-[18px] font-medium text-foreground">{t("newPlan")}</h2>

          <FormField label={t("planNameLabel")} htmlFor="planName">
            <Input
              id="planName"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={headcountName}
            />
          </FormField>

          <div className="flex flex-col gap-2">
            <span className="text-[14px] font-medium text-foreground">{t("employees")}</span>
            <EmployeePicker employees={employees} selected={selected} onChange={setSelected} />
          </div>

          <FormField label={t("creditsPerEmployeeLabel")} htmlFor="amount" required>
            <Input
              id="amount"
              type="number"
              inputMode="numeric"
              min={minCredits}
              step={1}
              value={creditCount}
              onChange={(e) => setCreditCount(e.target.value)}
              placeholder={t("minimumCreditsPlaceholder", { count: minCredits })}
            />
            <p className="mt-1 text-[13px] text-muted-foreground">
              {amount !== "" && Number(amount) > 0
                ? t("creditsAmountLine", { amount: Number(amount), price: creditPrice })
                : t("creditPriceNote", { price: creditPrice })}
            </p>
            {amount !== "" && Number(amount) < minAmount && (
              <p className="mt-1 text-[14px] text-destructive">
                {t("minimumAmountError", { amount: minAmount })}
              </p>
            )}
          </FormField>

          <div className="grid gap-4 sm:grid-cols-2">
            {/* #42 — only the 1st of a month is selectable */}
            <FormField label={t("startLabel")} htmlFor="startDate" required>
              <select
                id="startDate"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-12 w-full rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
              >
                {monthOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </FormField>
            {/* Client notes, 2026-09-17 — month and year, not an exact day */}
            <FormField label={t("endLabel")} htmlFor="endDate" required>
              <select
                id="endDate"
                value={endValue}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-12 w-full rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
              >
                <option value="" disabled>
                  {t("endLabel")}
                </option>
                {endOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          {summary && (
            <div className="flex flex-col gap-1 rounded-[10px] bg-[#f4f7f7] p-3">
              <p className="text-[15px] text-foreground">
                {t.rich("summaryLine", {
                  count: selected.size,
                  amount: Number(amount),
                  monthly: summary.monthly,
                  months: summary.months,
                  strong: (chunks) => <strong className="tabular-nums">{chunks}</strong>,
                })}
              </p>
              <p className="text-[13px] text-muted-foreground">
                {t("periodTotalNote", { total: summary.total })}
              </p>
            </div>
          )}

          <div className="flex gap-3">
            <Button disabled={!canActivate} onClick={() => setShowConfirm(true)}>
              {t("activatePlan")}
            </Button>
            <Button variant="secondary" className="bg-[#f4f7f7]" onClick={resetForm}>
              {tc("cancel")}
            </Button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : (data?.plans.length ?? 0) === 0 ? (
        <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
      ) : (
        <div className="flex flex-col gap-3">
          {data!.plans.map((plan) => (
            <PlanRow
              key={plan.id}
              plan={plan}
              employees={employees}
              minAmount={minAmount}
              creditPrice={creditPrice}
              isOpen={expanded === plan.id}
              onToggle={() => setExpanded(expanded === plan.id ? null : plan.id)}
              onCancel={() => setCancelTarget(plan)}
              onRemoveMember={removeMember}
              onChanged={refresh}
            />
          ))}
        </div>
      )}

      {/* #43 — standing-order confirmation */}
      <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("confirmTitle")}</DialogTitle>
          </DialogHeader>
          <dl className="flex flex-col gap-2 text-[15px]">
            <SummaryRow label={t("planNameLabel")} value={planName} />
            <SummaryRow label={t("amountPerEmployee")} value={`₪${Number(amount)}`} />
            <SummaryRow label={t("employees")} value={String(selected.size)} />
            <SummaryRow
              label={t("monthlyCost")}
              value={`₪${selected.size * (Number(amount) || 0)}`}
            />
            <SummaryRow label={t("startLabel")} value={monthLabel(startDate, locale)} />
            <SummaryRow
              label={t("endLabel")}
              value={endValue ? lastBilledMonth(endValue, locale) : "—"}
            />
          </dl>
          <p className="rounded-[10px] bg-[#fff6e5] p-3 text-[14px] text-[#7a5200]">
            {t("mandateNotice")}
          </p>
          <DialogFooter>
            <Button disabled={isCreating} onClick={() => create()}>
              {isCreating ? (
                <Spinner size="sm" className="border-white/30 border-t-white" />
              ) : (
                t("confirmAndActivate")
              )}
            </Button>
            <Button
              variant="secondary"
              className="bg-[#f4f7f7]"
              onClick={() => setShowConfirm(false)}
            >
              {tc("cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {cancelTarget && (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setCancelTarget(null);
          }}
          title={cancelTarget.name}
          description={t("cancelPlanDescription")}
          confirmLabel={t("cancelPlanConfirm")}
          destructive
          onConfirm={() => cancelPlan(cancelTarget.id)}
        />
      )}
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dd className="font-medium tabular-nums text-foreground">{value}</dd>
      <dt className="text-muted-foreground">{label}</dt>
    </div>
  );
}

/** One plan, plus the expanded panel carrying every edit action (#44, #45). */
function PlanRow({
  plan,
  employees,
  minAmount,
  creditPrice,
  isOpen,
  onToggle,
  onCancel,
  onRemoveMember,
  onChanged,
}: {
  plan: RetainerPlanRow;
  employees: EmployeeRow[];
  minAmount: number;
  creditPrice: number;
  isOpen: boolean;
  onToggle: () => void;
  onCancel: () => void;
  onRemoveMember: (memberId: string) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("business.retainer");
  const tc = useTranslations("common");
  const locale = useLocale();
  const meta = STATUS_META[plan.status];
  const editable = plan.status !== "cancelled";

  const [isAdding, setIsAdding] = useState(false);
  const [toAdd, setToAdd] = useState<Set<string>>(new Set());
  const [isEditing, setIsEditing] = useState(false);
  // Edited in whole credits, like a new plan (client notes 2026-10-20).
  const [newCredits, setNewCredits] = useState(
    String(Math.max(1, Math.round(plan.amountPerEmployee / creditPrice)))
  );
  const newAmount = String(Math.floor(Number(newCredits) || 0) * creditPrice);
  const [newEnd, setNewEnd] = useState(plan.endDate);

  // #45 — an edit never lands mid-cycle: the earliest last month is this one.
  const endOptions = useMemo(() => {
    const options = lastMonthOptions(firstOfThisMonthISO(), locale);
    return options.some((o) => o.value === plan.endDate)
      ? options
      : [{ value: plan.endDate, label: lastBilledMonth(plan.endDate, locale) }, ...options];
  }, [plan.endDate, locale]);

  const enrolled = new Set(plan.members.map((m) => m.employeeId));
  const available = employees.filter((e) => !enrolled.has(e.id));

  const { mutate: addMembers, isPending: isSavingMembers } = useMutation({
    mutationFn: () => addRetainerMembers(plan.id, [...toAdd]),
    onSuccess: (result) => {
      if (result.success) {
        trackEvent(B2B_EVENTS.benefitAssigned, { benefit_type: "monthly", employee_count: toAdd.size });
        toast.success(t("membersAdded"));
        setToAdd(new Set());
        setIsAdding(false);
        onChanged();
      } else toast.error(result.error ?? tc("error"));
    },
  });

  const { mutate: saveEdits, isPending: isSavingEdits } = useMutation({
    mutationFn: () =>
      updateRetainerPlan(plan.id, {
        amountPerEmployee: Number(newAmount),
        endDate: newEnd,
      }),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("planUpdated"));
        setIsEditing(false);
        onChanged();
      } else toast.error(result.error ?? tc("error"));
    },
  });

  return (
    <div
      className={cn(
        "rounded-[14px] border border-border bg-white",
        plan.status === "cancelled" && "opacity-60"
      )}
    >
      <div className="flex flex-wrap items-center gap-3 p-4">
        <button
          type="button"
          onClick={onToggle}
          aria-label={isOpen ? t("collapseDetails") : t("expandDetails")}
          aria-expanded={isOpen}
          className="text-muted-foreground"
        >
          <ChevronDown className={cn("size-4 transition-transform", isOpen && "rotate-180")} />
        </button>
        <span className="text-[16px] font-medium text-foreground">{plan.name}</span>
        <span
          className={cn("rounded-full px-2.5 py-0.5 text-[12px] font-medium", meta.className)}
          title={t(`statusTooltip.${meta.labelKey}`)}
        >
          {t(`status.${meta.labelKey}`)}
        </span>
        <span className="text-[14px] tabular-nums text-muted-foreground">
          {t("planMeta", {
            count: plan.memberCount,
            amount: plan.amountPerEmployee,
            monthly: plan.monthlyCost,
          })}
        </span>
        <span className="text-[13px] text-muted-foreground">
          {monthLabel(plan.startDate, locale)} — {lastBilledMonth(plan.endDate, locale)}
        </span>
        {editable && (
          <button
            type="button"
            onClick={onCancel}
            aria-label={t("cancelPlanAria", { name: plan.name })}
            className="ms-auto text-destructive hover:opacity-70"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {isOpen && (
        <div className="flex flex-col gap-4 border-t border-border px-4 py-4">
          {/* #44 — remove one employee without cancelling the plan */}
          {plan.members.length === 0 ? (
            <p className="text-[14px] text-muted-foreground">{t("noMembers")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {plan.members.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-1">
                  <span className="min-w-0 truncate text-[14px] text-foreground">
                    {m.fullName}
                    <span className="text-muted-foreground"> · {m.email}</span>
                  </span>
                  {editable && (
                    <button
                      type="button"
                      onClick={() => onRemoveMember(m.id)}
                      className="shrink-0 text-[13px] text-destructive hover:underline"
                    >
                      {t("removeFromPlan")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {editable && (
            <div className="flex flex-wrap gap-4 text-[14px]">
              <button
                type="button"
                className="flex items-center gap-1.5 text-primary hover:underline"
                onClick={() => {
                  setIsAdding((v) => !v);
                  setIsEditing(false);
                }}
              >
                <Plus className="size-4" />
                {t("addEmployees")}
              </button>
              <button
                type="button"
                className="flex items-center gap-1.5 text-primary hover:underline"
                onClick={() => {
                  setIsEditing((v) => !v);
                  setIsAdding(false);
                }}
              >
                <Pencil className="size-4" />
                {t("editAmountEndDate")}
              </button>
            </div>
          )}

          {/* #45.1 — add employees; their credit starts next cycle */}
          {isAdding && (
            <div className="flex flex-col gap-3 rounded-[10px] bg-[#fafafa] p-3">
              <EmployeePicker
                employees={available}
                selected={toAdd}
                onChange={setToAdd}
                emptyLabel={t("allEmployeesEnrolled")}
              />
              <div className="flex gap-3">
                <Button
                  disabled={toAdd.size === 0 || isSavingMembers}
                  onClick={() => addMembers()}
                >
                  {t("addToPlan")}
                </Button>
                <Button
                  variant="secondary"
                  className="bg-white"
                  onClick={() => setIsAdding(false)}
                >
                  {tc("cancel")}
                </Button>
              </div>
            </div>
          )}

          {/* #45.2 / #45.3 — amount and last month, never mid-cycle */}
          {isEditing && (
            <div className="flex flex-col gap-3 rounded-[10px] bg-[#fafafa] p-3">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label={t("creditsPerEmployeeLabel")} htmlFor={`amount-${plan.id}`}>
                  <Input
                    id={`amount-${plan.id}`}
                    type="number"
                    inputMode="numeric"
                    min={Math.max(1, Math.round(minAmount / creditPrice))}
                    step={1}
                    value={newCredits}
                    onChange={(e) => setNewCredits(e.target.value)}
                  />
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    {t("creditsAmountLine", { amount: Number(newAmount), price: creditPrice })}
                  </p>
                </FormField>
                <FormField label={t("endLabel")} htmlFor={`end-${plan.id}`}>
                  <select
                    id={`end-${plan.id}`}
                    value={newEnd}
                    onChange={(e) => setNewEnd(e.target.value)}
                    className="h-12 w-full rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
                  >
                    {endOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>
              <p className="text-[13px] text-muted-foreground">{t("editNotice")}</p>
              <div className="flex gap-3">
                <Button
                  disabled={Number(newAmount) < minAmount || !newEnd || isSavingEdits}
                  onClick={() => saveEdits()}
                >
                  {tc("save")}
                </Button>
                <Button
                  variant="secondary"
                  className="bg-white"
                  onClick={() => setIsEditing(false)}
                >
                  {tc("cancel")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
