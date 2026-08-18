/**
 * Billing period arithmetic for My Income — therapist note T60.
 *
 * Lives outside the server-actions file because a `"use server"` module may
 * only export async functions; these are plain helpers shared by the page and
 * the actions.
 */

export interface BillingPeriod {
  /** First day of the billing month, ISO. */
  start: string;
  /** Last day of the billing month, ISO. */
  end: string;
  /**
   * Hebrew month label, e.g. "יולי 2026".
   *
   * Kept in Hebrew because it is embedded in notification payloads, Inngest
   * jobs and emails, none of which run with a request locale. Anything the
   * user reads on screen must use `formatPeriodLabel` instead, which follows
   * the active UI language.
   */
  label: string;
}

/** BCP-47 tag for a UI language, used for every period label the user sees. */
function dateLocale(locale: string) {
  return locale === "he" ? "he-IL" : "en-GB";
}

/** First day of a period as a local Date, without UTC-parsing surprises. */
function startOfPeriod(isoDate: string): Date {
  const [year, month] = isoDate.slice(0, 10).split("-").map(Number);
  return new Date(year, (month || 1) - 1, 1);
}

/** "יולי 2026" / "July 2026" — the on-screen label for a billing period. */
export function formatPeriodLabel(period: BillingPeriod, locale: string): string {
  return startOfPeriod(period.start).toLocaleDateString(dateLocale(locale), {
    month: "long",
    year: "numeric",
  });
}

export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

export function periodFor(year: number, monthIndex: number): BillingPeriod {
  const start = new Date(year, monthIndex, 1);
  const end = new Date(year, monthIndex + 1, 0);
  return {
    start: toIsoDate(start),
    end: toIsoDate(end),
    label: start.toLocaleDateString("he-IL", { month: "long", year: "numeric" }),
  };
}

export function periodFromIso(isoDate: string): BillingPeriod {
  const date = new Date(isoDate);
  return periodFor(date.getFullYear(), date.getMonth());
}

/**
 * Which billing month My Income shows — T60.
 *
 * Up to the 10th the therapist still owes last month's invoice, so that is the
 * period in front of them. From the 11th last month is closed and the current
 * month is what's accumulating.
 */
export function resolveCurrentPeriod(today = new Date()): {
  period: BillingPeriod;
  isApprovalWindow: boolean;
} {
  const isApprovalWindow = today.getDate() <= 10;
  const anchor = new Date(today.getFullYear(), today.getMonth() - (isApprovalWindow ? 1 : 0), 1);
  return {
    period: periodFor(anchor.getFullYear(), anchor.getMonth()),
    isApprovalWindow,
  };
}

/** The 10th of the month after the period — the submission deadline (T60/T71). */
export function approvalDeadline(period: BillingPeriod): string {
  const date = new Date(period.end);
  date.setDate(1);
  date.setMonth(date.getMonth() + 1);
  date.setDate(10);
  return toIsoDate(date);
}

/** DD/MM/YYYY, the format the invoice and history tables display. */
export function formatIsoDate(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : isoDate;
}
