/**
 * CSV export of the employees behind one spending row — B2B note #35.6.
 *
 * Same BOM-first convention as the roster export so Excel reads the Hebrew
 * headers correctly.
 */

const BOM = "﻿";

function cell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export interface SpendingCsvRow {
  fullName: string;
  email: string;
  claimed: boolean;
}

/**
 * Column headers and the yes/no values land in a file the user opens in Excel,
 * so they are user-visible text. This module has no request context of its own —
 * the caller (a client component) resolves them through next-intl and passes
 * them in; the Hebrew defaults keep the signature backwards compatible.
 */
export interface SpendingCsvLabels {
  fullName: string;
  email: string;
  claimed: string;
  yes: string;
  no: string;
}

const HEBREW_LABELS: SpendingCsvLabels = {
  fullName: "שם מלא",
  email: "מייל",
  claimed: "מומש",
  yes: "כן",
  no: "לא",
};

export function buildSpendingRecipientsCsv(
  rows: SpendingCsvRow[],
  labels: SpendingCsvLabels = HEBREW_LABELS
): string {
  const header = [labels.fullName, labels.email, labels.claimed].map(cell).join(",");
  const body = rows.map((r) =>
    [r.fullName, r.email, r.claimed ? labels.yes : labels.no].map(cell).join(",")
  );
  return BOM + [header, ...body].join("\r\n") + "\r\n";
}
