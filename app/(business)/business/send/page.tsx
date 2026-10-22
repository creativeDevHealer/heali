"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, PartyPopper, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { B2B_EVENTS, GA_CURRENCY, trackEvent } from "@/lib/analytics/events";
import { DEFAULT_CREDIT_PRICE } from "@/lib/business/credits";
import { fetchEmployees, type EmployeeRow } from "../dashboard/employees/actions";
import { createGiftSend, fetchDepartments, fetchGiftConfig } from "./actions";
import {
  GIFT_PACKAGES,
  MIN_GIFT_AMOUNT,
  AMOUNT_PRESETS,
  type GiftPackageKey,
} from "./constants";

/**
 * What the wizard shows before the live config arrives — #94/#96 make packages,
 * presets and the minimum admin-editable, and these are the shipped defaults.
 * The labels resolve through the translator so the placeholder is in the
 * reader's language too, rather than flashing Hebrew and then settling.
 */
function fallbackConfig(t: (key: string) => string) {
  return {
    packages: GIFT_PACKAGES.map((p) => ({
      key: p.key as string,
      label: t(`fallbackPackage.${p.key}`),
      description: "",
    })),
    presets: [...AMOUNT_PRESETS] as number[],
    minAmount: MIN_GIFT_AMOUNT,
    creditPrice: DEFAULT_CREDIT_PRICE,
    cardPayments: false,
  };
}

/** BCP-47 tag for the active UI language, used for every date the org sees. */
function dateLocale(locale: string) {
  return locale === "he" ? "he-IL" : "en-GB";
}

/**
 * Month names for the filters come from the active locale rather than a keyed
 * list — they are calendar names, not UI copy.
 */
function monthNames(locale: string): string[] {
  const format = new Intl.DateTimeFormat(dateLocale(locale), { month: "long" });
  return Array.from({ length: 12 }, (_, i) => format.format(new Date(2024, i, 1)));
}

/** Titles are resolved through `t()` at render — see the `steps` namespace. */
const STEP_KEYS = ["employees", "giftType", "timing", "payment", "done"];

function monthOf(iso: string | null): number | null {
  if (!iso) return null;
  return new Date(iso).getMonth() + 1;
}

function SendWizardInner() {
  const t = useTranslations("business.send");
  const tc = useTranslations("common");
  const router = useRouter();
  const params = useSearchParams();

  const [step, setStep] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  // #23 — arriving from an event card opens pre-filtered to this month.
  // Seeded lazily from the URL rather than written in an effect, so there's no
  // render where the filter is briefly wrong.
  const eventParam = params.get("event");
  const [birthdayMonths, setBirthdayMonths] = useState<Set<number>>(() =>
    eventParam === "birthday" ? new Set([new Date().getMonth() + 1]) : new Set()
  );
  const [anniversaryMonths, setAnniversaryMonths] = useState<Set<number>>(() =>
    eventParam === "anniversary" ? new Set([new Date().getMonth() + 1]) : new Set()
  );
  const [departments, setDepartments] = useState<Set<string>>(new Set());

  // #11 — a package chosen on the landing page arrives pre-selected.
  const [packageKey, setPackageKey] = useState<GiftPackageKey>(
    (params.get("package") as GiftPackageKey) ?? "all"
  );
  const [amount, setAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");
  const [useCustom, setUseCustom] = useState(false);
  const [sendOn, setSendOn] = useState<string>("");
  // Client notes, 2026-09-17 — "schedule a gift" and "add a company greeting"
  // on the employees page open the wizard with that part ready.
  const [scheduleLater, setScheduleLater] = useState(() => params.get("schedule") === "1");
  const [greeting, setGreeting] = useState("");
  const focusGreeting = params.get("greeting") === "1";
  // Back from CardCom without a completed payment.
  const paymentFailed = params.get("payment") === "failed";
  const [isSending, setIsSending] = useState(false);
  const [result, setResult] = useState<{ count: number; total: number } | null>(null);

  const { data: employees = [], isLoading } = useQuery({
    queryKey: ["org-employees"],
    queryFn: fetchEmployees,
  });
  const { data: departmentOptions = [] } = useQuery({
    queryKey: ["org-departments"],
    queryFn: fetchDepartments,
  });
  const fallback = useMemo(() => fallbackConfig(t), [t]);
  const { data: config = fallback } = useQuery({
    queryKey: ["b2b-gift-config"],
    queryFn: fetchGiftConfig,
  });


  // #55 / #62 — all three filters apply together with AND logic.
  const visible = useMemo(() => {
    const q = search.trim();
    return employees.filter((e) => {
      if (q && !e.fullName.includes(q) && !e.email.includes(q)) return false;
      if (departments.size > 0 && (!e.department || !departments.has(e.department))) return false;
      if (birthdayMonths.size > 0) {
        const m = monthOf(e.dateOfBirth);
        // #62.1 — an employee with no DOB can't match a month.
        if (!m || !birthdayMonths.has(m)) return false;
      }
      if (anniversaryMonths.size > 0) {
        const m = monthOf(e.startDate);
        if (!m || !anniversaryMonths.has(m)) return false;
      }
      return true;
    });
  }, [employees, search, departments, birthdayMonths, anniversaryMonths]);

  // Derived rather than seeded into state, so the first preset is correct as
  // soon as the config lands without an effect writing state mid-render.
  const selectedPreset = amount ?? config.presets[0] ?? MIN_GIFT_AMOUNT;
  // Client notes 2026-10-20 — "other" is a number of whole credits, not shekels.
  const minCredits = Math.max(1, Math.round(config.minAmount / config.creditPrice));
  const customCredits = Math.floor(Number(customAmount) || 0);
  const finalAmount = useCustom ? customCredits * config.creditPrice : selectedPreset;
  const total = finalAmount * selected.size;
  const amountValid = finalAmount >= config.minAmount;

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const handleSend = async () => {
    setIsSending(true);
    const res = await createGiftSend({
      employeeIds: [...selected],
      adHocRecipients: [],
      packageKey,
      amountPerEmployee: finalAmount,
      sendOn: scheduleLater && sendOn ? sendOn : null,
      greetingMessage: greeting,
    });
    if (res.success) {
      // Client notes 2026-10-19 — creating the gift and assigning it to its
      // recipients are separate B2B funnel steps, even though one click does
      // both. Payment is counted on /business/send/complete.
      const benefit = { benefit_type: "gift", package_key: packageKey };
      trackEvent(B2B_EVENTS.benefitCreated, {
        ...benefit,
        value: res.totalAmount ?? 0,
        currency: GA_CURRENCY,
        scheduled: Boolean(scheduleLater && sendOn),
      });
      trackEvent(B2B_EVENTS.benefitAssigned, { ...benefit, employee_count: res.recipientCount ?? 0 });
    }
    if (res.success && res.redirectUrl) {
      // Paid on CardCom's page, which sends the organisation back to
      // /business/send/complete — the button stays busy until the page leaves.
      window.location.assign(res.redirectUrl);
      return;
    }
    setIsSending(false);
    if (!res.success) {
      toast.error(res.error ?? tc("error"));
      return;
    }
    setResult({ count: res.recipientCount ?? 0, total: res.totalAmount ?? 0 });
    setStep(5);
  };

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-[900px] px-4 py-8 md:px-8">
        {/* #54 — full-screen flow, separate from the dashboard */}
        <div className="mb-8 flex items-center justify-between">
          <h1 className="text-[24px] font-semibold text-foreground md:text-[30px]">{t("title")}</h1>
          <Link href="/business/dashboard" className="text-[15px] text-muted-foreground hover:underline">
            {t("exit")}
          </Link>
        </div>

        {paymentFailed && (
          <p className="mb-6 rounded-[10px] bg-destructive/10 p-4 text-[14px] text-destructive">
            {t("paymentFailed")}
          </p>
        )}

        <ol className="mb-8 flex flex-wrap gap-2">
          {STEP_KEYS.map((stepKey, i) => (
            <li
              key={stepKey}
              className={cn(
                "flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px]",
                step === i + 1
                  ? "bg-primary text-white"
                  : step > i + 1
                    ? "bg-accent/25 text-primary"
                    : "bg-white text-muted-foreground border border-border"
              )}
            >
              {step > i + 1 ? <Check className="size-3.5" /> : <span>{i + 1}</span>}
              {t(`steps.${stepKey}`)}
            </li>
          ))}
        </ol>

        {/* ── Step 1: who gets it ─────────────────────────────────── */}
        {step === 1 && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-wrap gap-3">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("searchPlaceholder")}
                  className="ps-10"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setBirthdayMonths(new Set());
                  setAnniversaryMonths(new Set());
                  setDepartments(new Set());
                }}
                className="text-[14px] text-primary hover:underline"
              >
                {t("clearFilters")}
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <MonthFilter
                label={t("birthdayFilter")}
                selected={birthdayMonths}
                onChange={setBirthdayMonths}
              />
              <MonthFilter
                label={t("anniversaryFilter")}
                selected={anniversaryMonths}
                onChange={setAnniversaryMonths}
              />
              <div className="flex flex-col gap-1.5">
                <span className="text-[13px] font-medium text-foreground">{t("department")}</span>
                <div className="flex max-h-[120px] flex-wrap gap-1.5 overflow-auto">
                  {departmentOptions.map((d) => (
                    <button
                      key={d.name}
                      type="button"
                      onClick={() =>
                        setDepartments((prev) => {
                          const next = new Set(prev);
                          if (next.has(d.name)) next.delete(d.name);
                          else next.add(d.name);
                          return next;
                        })
                      }
                      className={cn(
                        "rounded-full px-3 py-1 text-[13px] transition-colors",
                        departments.has(d.name)
                          ? "bg-primary text-white"
                          : "border border-border bg-white text-foreground"
                      )}
                    >
                      {d.name} ({d.count})
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setSelected(new Set(visible.map((e) => e.id)))}
                className="text-[14px] text-primary hover:underline"
              >
                {t("selectAll", { count: visible.length })}
              </button>
              {/* #57 — selection banner, live */}
              {selected.size > 0 && (
                <span className="rounded-full bg-accent/25 px-3 py-1 text-[14px] text-primary">
                  {t("employeesSelected", { count: selected.size })}
                </span>
              )}
            </div>

            {isLoading ? (
              <div className="flex justify-center py-12"><Spinner /></div>
            ) : (
              <EmployeeTable employees={visible} selected={selected} onToggle={toggle} />
            )}

            <div className="flex justify-start">
              <Button disabled={selected.size === 0} onClick={() => setStep(2)}>
                {t("continue")}
                <ArrowLeft className="size-4 ltr:order-first" />
              </Button>
            </div>
          </div>
        )}

        {/* ── Step 2: what they get ───────────────────────────────── */}
        {step === 2 && (
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-3">
              <h2 className="text-[18px] font-medium text-foreground">{t("giftTypeLabel")}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {config.packages.map((pkg) => (
                  <button
                    key={pkg.key}
                    type="button"
                    onClick={() => setPackageKey(pkg.key as GiftPackageKey)}
                    className={cn(
                      "rounded-[12px] border p-4 text-right transition-colors",
                      packageKey === pkg.key
                        ? "border-primary bg-primary/5"
                        : "border-border bg-white hover:border-primary/40"
                    )}
                  >
                    <span className="text-[16px] font-medium text-foreground">{pkg.label}</span>
                    {pkg.description && (
                      <span className="mt-1 block text-[13px] text-muted-foreground">
                        {pkg.description}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <h2 className="text-[18px] font-medium text-foreground">{t("creditPerEmployee")}</h2>
              <div className="flex flex-wrap gap-2">
                {config.presets.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setUseCustom(false);
                      setAmount(preset);
                    }}
                    className={cn(
                      "rounded-[10px] border px-5 py-2.5 text-[15px] transition-colors",
                      !useCustom && selectedPreset === preset
                        ? "border-primary bg-primary/5 font-medium text-primary"
                        : "border-border bg-white text-foreground"
                    )}
                  >
                    ₪{preset}
                    <span className="ms-1.5 text-[13px] text-muted-foreground">
                      · {t("creditCount", { count: Math.round(preset / config.creditPrice) })}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setUseCustom(true)}
                  className={cn(
                    "rounded-[10px] border px-5 py-2.5 text-[15px] transition-colors",
                    useCustom
                      ? "border-primary bg-primary/5 font-medium text-primary"
                      : "border-border bg-white text-foreground"
                  )}
                >
                  {t("customAmount")}
                </button>
              </div>
              {useCustom && (
                <FormField
                  label={t("customCreditsLabel", { count: minCredits })}
                  htmlFor="customAmount"
                >
                  <Input
                    id="customAmount"
                    type="number"
                    inputMode="numeric"
                    min={minCredits}
                    step={1}
                    value={customAmount}
                    onChange={(e) => setCustomAmount(e.target.value)}
                  />
                </FormField>
              )}
              <p className="text-[13px] text-muted-foreground">
                {t("creditPriceNote", { price: config.creditPrice })}
              </p>
            </div>

            {/* #65 — live order summary */}
            <OrderSummary
              count={selected.size}
              packageLabel={config.packages.find((p) => p.key === packageKey)?.label ?? ""}
              amount={finalAmount}
              total={total}
            />

            <div className="flex gap-3">
              <Button disabled={!amountValid} onClick={() => setStep(3)}>{t("continue")}</Button>
              <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setStep(1)}>
                {t("back")}
              </Button>
            </div>
          </div>
        )}

        {/* ── Step 3: when ────────────────────────────────────────── */}
        {step === 3 && (
          <div className="flex flex-col gap-5">
            <h2 className="text-[18px] font-medium text-foreground">{t("whenToSend")}</h2>
            <div className="flex flex-col gap-3">
              <label className="flex items-center gap-3 rounded-[10px] border border-border bg-white p-4">
                <input
                  type="radio"
                  checked={!scheduleLater}
                  onChange={() => setScheduleLater(false)}
                  className="size-4 accent-primary"
                />
                <span className="text-[15px] text-foreground">{t("sendNow")}</span>
              </label>
              <label className="flex flex-col gap-3 rounded-[10px] border border-border bg-white p-4">
                <span className="flex items-center gap-3">
                  <input
                    type="radio"
                    checked={scheduleLater}
                    onChange={() => setScheduleLater(true)}
                    className="size-4 accent-primary"
                  />
                  <span className="text-[15px] text-foreground">{t("scheduleForDate")}</span>
                </span>
                {scheduleLater && (
                  <Input
                    type="date"
                    value={sendOn}
                    min={new Date().toISOString().split("T")[0]}
                    onChange={(e) => setSendOn(e.target.value)}
                  />
                )}
              </label>
            </div>
            {/* Client notes, 2026-09-17 — a greeting from the company, shown in
                every recipient's email. */}
            <FormField label={t("greetingLabel")} htmlFor="greeting">
              <textarea
                id="greeting"
                value={greeting}
                maxLength={500}
                rows={3}
                autoFocus={focusGreeting}
                onChange={(e) => setGreeting(e.target.value)}
                placeholder={t("greetingPlaceholder")}
                className="w-full rounded-[10px] border border-border-input bg-white p-3 text-[15px]"
              />
              <span className="mt-1 block text-[13px] text-muted-foreground">
                {t("greetingHint")} · {greeting.length}/500
              </span>
            </FormField>
            <div className="flex gap-3">
              <Button disabled={scheduleLater && !sendOn} onClick={() => setStep(4)}>
                {t("continue")}
              </Button>
              <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setStep(2)}>
                {t("back")}
              </Button>
            </div>
          </div>
        )}

        {/* ── Step 4: payment ─────────────────────────────────────── */}
        {step === 4 && (
          <div className="flex flex-col gap-5">
            <h2 className="text-[18px] font-medium text-foreground">{t("steps.payment")}</h2>
            <OrderSummary
              count={selected.size}
              packageLabel={config.packages.find((p) => p.key === packageKey)?.label ?? ""}
              amount={finalAmount}
              total={total}
            />
            {/* #67 — paid on CardCom's secure page before anything is sent,
                with the tax invoice emailed by CardCom. Without CardCom the send
                is recorded with payment pending, never silently as paid. */}
            {config.cardPayments ? (
              <p className="rounded-[10px] bg-[#f4f7f7] p-4 text-[14px] text-foreground">
                {t("securePaymentNotice")}
              </p>
            ) : (
              <>
                <p className="rounded-[10px] bg-[#FFF4D6] p-4 text-[14px] text-[#9A6700]">
                  {t("paymentPendingNotice")}
                </p>
                <p className="text-[14px] text-muted-foreground">{t("invoiceNotice")}</p>
              </>
            )}
            <div className="flex gap-3">
              <Button onClick={handleSend} disabled={isSending}>
                {isSending ? (
                  <Spinner size="sm" className="border-white/30 border-t-white" />
                ) : config.cardPayments ? (
                  t("continueToPayment")
                ) : (
                  t("confirmAndSend")
                )}
              </Button>
              <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setStep(3)}>
                {t("back")}
              </Button>
            </div>
          </div>
        )}

        {/* ── Step 5: confirmation (#69) ──────────────────────────── */}
        {step === 5 && result && (
          <div className="flex flex-col items-center gap-4 rounded-[16px] border border-border bg-white p-8 text-center">
            <PartyPopper className="size-10 text-primary" />
            <h2 className="text-[22px] font-semibold text-foreground">{t("giftSent")}</h2>
            <dl className="flex flex-col gap-1 text-[15px] text-muted-foreground">
              <div>{t("recipientsLine", { count: result.count })}</div>
              <div>
                {t("giftTypeLine", {
                  type: config.packages.find((p) => p.key === packageKey)?.label ?? "",
                })}
              </div>
              <div>{t("creditPerEmployeeLine", { amount: finalAmount })}</div>
              <div>{t("totalLine", { total: result.total })}</div>
              {scheduleLater && sendOn && <div>{t("sendDateLine", { date: sendOn })}</div>}
            </dl>
            <p className="text-[14px] text-muted-foreground">{t("confirmationNote")}</p>
            <Button onClick={() => router.push("/business/dashboard")}>
              {t("backToDashboard")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function OrderSummary({
  count,
  packageLabel,
  amount,
  total,
}: {
  count: number;
  packageLabel: string;
  amount: number;
  total: number;
}) {
  const t = useTranslations("business.send");
  return (
    <div className="flex flex-col gap-2 rounded-[12px] border border-border bg-white p-4 text-[15px]">
      <Row label={t("employeesSelectedLabel")} value={String(count)} />
      <Row label={t("giftTypeShort")} value={packageLabel} />
      <Row label={t("creditPerEmployee")} value={`₪${amount}`} />
      <div className="h-px bg-border" />
      <Row label={t("totalDue")} value={`₪${total}`} strong />
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between">
      <span className={strong ? "font-semibold text-foreground" : "text-muted-foreground"}>
        {value}
      </span>
      <span className={strong ? "font-semibold text-foreground" : "text-muted-foreground"}>
        {label}
      </span>
    </div>
  );
}

/** #55 / #62 — multi-select month filter. */
function MonthFilter({
  label,
  selected,
  onChange,
}: {
  label: string;
  selected: Set<number>;
  onChange: (next: Set<number>) => void;
}) {
  const locale = useLocale();
  const months = useMemo(() => monthNames(locale), [locale]);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium text-foreground">{label}</span>
      <div className="flex max-h-[120px] flex-wrap gap-1 overflow-auto">
        {months.map((name, i) => {
          const month = i + 1;
          const active = selected.has(month);
          return (
            <button
              key={name}
              type="button"
              onClick={() => {
                const next = new Set(selected);
                if (next.has(month)) next.delete(month);
                else next.add(month);
                onChange(next);
              }}
              className={cn(
                "rounded-full px-2.5 py-1 text-[12px] transition-colors",
                active ? "bg-primary text-white" : "border border-border bg-white text-foreground"
              )}
            >
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function EmployeeTable({
  employees,
  selected,
  onToggle,
}: {
  employees: EmployeeRow[];
  selected: Set<string>;
  onToggle: (id: string) => void;
}) {
  const t = useTranslations("business.send");

  if (employees.length === 0) {
    return (
      <p className="rounded-[12px] border border-border bg-white py-12 text-center text-[15px] text-muted-foreground">
        {t("noMatchingEmployees")}
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-[12px] border border-border bg-white">
      <table className="w-full min-w-[640px] text-[14px]">
        <thead>
          <tr className="border-b border-border text-[12px] uppercase tracking-wide text-muted-foreground">
            <th className="px-4 py-3 text-right font-semibold">{t("colSelect")}</th>
            <th className="px-4 py-3 text-right font-semibold">{t("colEmployee")}</th>
            <th className="px-4 py-3 text-right font-semibold">{t("colEmail")}</th>
            <th className="px-4 py-3 text-right font-semibold">{t("department")}</th>
            <th className="px-4 py-3 text-right font-semibold">{t("colDateOfBirth")}</th>
            <th className="px-4 py-3 text-right font-semibold">{t("colStartDate")}</th>
          </tr>
        </thead>
        <tbody>
          {employees.map((e) => (
            <tr key={e.id} className="border-b border-border last:border-0">
              <td className="px-4 py-3">
                <input
                  type="checkbox"
                  checked={selected.has(e.id)}
                  onChange={() => onToggle(e.id)}
                  aria-label={t("selectEmployeeAria", { name: e.fullName })}
                  className="size-4 accent-primary"
                />
              </td>
              <td className="px-4 py-3 text-foreground">{e.fullName}</td>
              <td className="px-4 py-3 text-muted-foreground">{e.email}</td>
              <td className="px-4 py-3 text-foreground">{e.department ?? "—"}</td>
              <td className="px-4 py-3 tabular-nums text-muted-foreground">
                {shortDate(e.dateOfBirth)}
              </td>
              <td className="px-4 py-3 tabular-nums text-muted-foreground">
                {shortDate(e.startDate)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function shortDate(iso: string | null) {
  if (!iso) return "—";
  const [, m, d] = iso.split("-");
  return d && m ? `${d}/${m}` : iso;
}

export default function SendGiftPage() {
  return (
    <Suspense fallback={null}>
      <SendWizardInner />
    </Suspense>
  );
}
