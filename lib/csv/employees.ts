/**
 * CSV template and export for the employee roster — B2B notes #25, #26.1, #60.
 *
 * The template is handed to the user pre-formatted rather than asking them to
 * guess the structure. Required headers carry a `*`, and one example row shows
 * the expected date format.
 *
 * A BOM is prepended so Excel opens the Hebrew headers as UTF-8 instead of
 * mojibake — without it the file looks corrupt to most Israeli users.
 */

const BOM = "﻿";

export const EMPLOYEE_CSV_HEADERS = [
  "שם מלא*",
  "מייל*",
  "מחלקה*",
  "תאריך לידה",
  "תאריך תחילת עבודה*",
] as const;

const EXAMPLE_ROW = ["ישראל ישראלי", "israel@company.co.il", "פיתוח", "14/03/1990", "01/09/2023"];

/** Escapes a value for CSV: quote it when it contains a comma, quote or newline. */
function cell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function buildEmployeeTemplateCsv(): string {
  return (
    BOM +
    [EMPLOYEE_CSV_HEADERS.join(","), EXAMPLE_ROW.map(cell).join(",")].join("\r\n") +
    "\r\n"
  );
}

export interface ExportableEmployee {
  fullName: string;
  email: string;
  department: string | null;
  dateOfBirth: string | null;
  startDate: string | null;
}

/** #25 — "Export CSV" from the roster table. */
export function buildEmployeeExportCsv(employees: ExportableEmployee[]): string {
  const rows = employees.map((e) =>
    [
      e.fullName,
      e.email,
      e.department ?? "",
      e.dateOfBirth ? toDisplayDate(e.dateOfBirth) : "",
      e.startDate ? toDisplayDate(e.startDate) : "",
    ]
      .map(cell)
      .join(",")
  );
  return BOM + [EMPLOYEE_CSV_HEADERS.join(","), ...rows].join("\r\n") + "\r\n";
}

/** ISO from the database back to the DD/MM/YYYY the template demonstrates. */
function toDisplayDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

/** Triggers a client-side download without a round-trip to the server. */
export function downloadCsv(filename: string, contents: string) {
  const blob = new Blob([contents], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
