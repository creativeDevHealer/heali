"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Info, Pencil, Plus, X } from "lucide-react";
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
import { fetchEmployees, type EmployeeRow } from "../employees/actions";
import {
  fetchRetainerPlans,
  createRetainerPlan,
  cancelRetainerPlan,
  removeRetainerMember,
  addRetainerMembers,
  updateRetainerPlan,
  type RetainerPlanRow,
  type RetainerStatus,
} from "./actions";

const MIN_AMOUNT = 150;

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

/** #42 — plans always start on the 1st, so only 1sts are offered. */
function upcomingFirsts(locale: string, count = 12): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  const base = new Date();
  base.setDate(1);
  base.setHours(0, 0, 0, 0);
  for (let i = 0; i < count; i++) {
    const d = new Date(base);
    d.setMonth(d.getMonth() + i);
    out.push({
      value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`,
      label: d.toLocaleDateString(dateLocale(locale), { month: "long", year: "numeric" }),
    });
  }
  return out;
}

/** #45 — no edit lands mid-cycle, so an end date can only be the 1st of next month or later. */
function firstOfNextMonthISO() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function monthsBetween(start: string, end: string) {
  const s = new Date(start);
  const e = new Date(end);
  return (e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth());
}

function formatDate(iso: string) {
  const [y, m, d] = iso.split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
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
  const [amount, setAmount] = useState("");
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

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["org-retainers"] });

  const resetForm = () => {
    setShowForm(false);
    setShowConfirm(false);
    setName("");
    setAmount("");
    setEndDate("");
    setStartDate(monthOptions[0].value);
    setSelected(new Set());
  };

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

  // #40 — live "employees × amount × months = total"
  const summary = useMemo(() => {
    const value = Number(amount) || 0;
    if (!startDate || !endDate || selected.size === 0 || value <= 0) return null;
    const months = monthsBetween(startDate, endDate);
    if (months <= 0) return null;
    return { months, total: selected.size * value * months };
  }, [amount, startDate, endDate, selected]);

  // #41 — three conditions, checked inline; the modal only opens once all pass.
  const canActivate =
    selected.size > 0 &&
    Number(amount) >= MIN_AMOUNT &&
    Boolean(startDate && endDate) &&
    new Date(endDate) > new Date(startDate);

  // #38 — the name is optional; an unnamed plan is labelled by its headcount.
  const headcountName = t("employeesSelectedName", { count: selected.size });
  const planName = name.trim() || headcountName;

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

          <FormField label={t("amountPerEmployeeLabel")} htmlFor="amount" required>
            <Input
              id="amount"
              type="number"
              min={MIN_AMOUNT}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={t("minimumAmountPlaceholder", { amount: MIN_AMOUNT })}
            />
            {amount !== "" && Number(amount) < MIN_AMOUNT && (
              <p className="mt-1 text-[14px] text-destructive">
                {t("minimumAmountError", { amount: MIN_AMOUNT })}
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
            <FormField label={t("endLabel")} htmlFor="endDate" required>
              <Input
                id="endDate"
                type="date"
                value={endDate}
                min={startDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
              {endDate && new Date(endDate) <= new Date(startDate) && (
                <p className="mt-1 text-[14px] text-destructive">{t("endAfterStartError")}</p>
              )}
            </FormField>
          </div>

          {summary && (
            <p className="rounded-[10px] bg-[#f4f7f7] p-3 text-[15px] text-foreground">
              {t.rich("summaryLine", {
                count: selected.size,
                amount: Number(amount),
                months: summary.months,
                total: summary.total,
                strong: (chunks) => <strong className="tabular-nums">{chunks}</strong>,
              })}
            </p>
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
            <SummaryRow label={t("startLabel")} value={formatDate(startDate)} />
            <SummaryRow label={t("endLabel")} value={endDate ? formatDate(endDate) : "—"} />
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
  isOpen,
  onToggle,
  onCancel,
  onRemoveMember,
  onChanged,
}: {
  plan: RetainerPlanRow;
  employees: EmployeeRow[];
  isOpen: boolean;
  onToggle: () => void;
  onCancel: () => void;
  onRemoveMember: (memberId: string) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("business.retainer");
  const tc = useTranslations("common");
  const meta = STATUS_META[plan.status];
  const editable = plan.status !== "cancelled";

  const [isAdding, setIsAdding] = useState(false);
  const [toAdd, setToAdd] = useState<Set<string>>(new Set());
  const [isEditing, setIsEditing] = useState(false);
  const [newAmount, setNewAmount] = useState(String(plan.amountPerEmployee));
  const [newEnd, setNewEnd] = useState(plan.endDate);

  const enrolled = new Set(plan.members.map((m) => m.employeeId));
  const available = employees.filter((e) => !enrolled.has(e.id));

  const { mutate: addMembers, isPending: isSavingMembers } = useMutation({
    mutationFn: () => addRetainerMembers(plan.id, [...toAdd]),
    onSuccess: (result) => {
      if (result.success) {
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
        <span className="text-[13px] tabular-nums text-muted-foreground">
          {formatDate(plan.startDate)} — {formatDate(plan.endDate)}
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

          {/* #45.2 / #45.3 — amount and end date, never mid-cycle */}
          {isEditing && (
            <div className="flex flex-col gap-3 rounded-[10px] bg-[#fafafa] p-3">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label={t("amountPerEmployeeLabel")} htmlFor={`amount-${plan.id}`}>
                  <Input
                    id={`amount-${plan.id}`}
                    type="number"
                    min={MIN_AMOUNT}
                    value={newAmount}
                    onChange={(e) => setNewAmount(e.target.value)}
                  />
                </FormField>
                <FormField label={t("endDateLabel")} htmlFor={`end-${plan.id}`}>
                  <Input
                    id={`end-${plan.id}`}
                    type="date"
                    value={newEnd}
                    min={firstOfNextMonthISO()}
                    onChange={(e) => setNewEnd(e.target.value)}
                  />
                </FormField>
              </div>
              <p className="text-[13px] text-muted-foreground">{t("editNotice")}</p>
              <div className="flex gap-3">
                <Button
                  disabled={Number(newAmount) < MIN_AMOUNT || !newEnd || isSavingEdits}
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
