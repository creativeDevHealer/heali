"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import ExcelJS from "exceljs";
import { getLocale, getTranslations } from "next-intl/server";
import { fetchMyOrg } from "../../actions";

interface ActionResult {
  success: boolean;
  error?: string;
}

export interface EmployeeRow {
  id: string;
  fullName: string;
  email: string;
  department: string | null;
  dateOfBirth: string | null;
  startDate: string | null;
}

export interface EmployeeInput {
  fullName: string;
  email: string;
  department: string;
  dateOfBirth: string | null;
  startDate: string | null;
}

/** #25 — the org's roster. */
export async function fetchEmployees(): Promise<EmployeeRow[]> {
  const org = await fetchMyOrg();
  if (!org) return [];

  const admin = createAdminClient();
  const { data } = await admin
    .from("org_employees")
    .select("id, full_name, email, department, date_of_birth, start_date")
    .eq("org_id", org.id)
    .order("full_name", { ascending: true });

  return (data ?? []).map((r: Record<string, unknown>) => ({
    id: r.id as string,
    fullName: r.full_name as string,
    email: r.email as string,
    department: (r.department as string) ?? null,
    dateOfBirth: (r.date_of_birth as string) ?? null,
    startDate: (r.start_date as string) ?? null,
  }));
}

const normaliseEmail = (email: string) => email.trim().toLowerCase();

export async function upsertEmployee(
  input: EmployeeInput,
  id?: string
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };

  const fullName = input.fullName.trim();
  const email = normaliseEmail(input.email);
  if (fullName.length < 2) return { success: false, error: t("fullNameRequired") };
  if (!email.includes("@")) return { success: false, error: t("invalidEmailAddress") };

  const admin = createAdminClient();
  const row = {
    org_id: org.id,
    full_name: fullName,
    email,
    department: input.department.trim() || null,
    date_of_birth: input.dateOfBirth || null,
    start_date: input.startDate || null,
  };

  const { error } = id
    ? await admin.from("org_employees").update(row).eq("id", id).eq("org_id", org.id)
    : await admin.from("org_employees").insert(row);

  if (error) {
    // #28 — email is the unique identifier; a clash means they're already here.
    if (error.code === "23505") {
      return { success: false, error: t("employeeEmailExists") };
    }
    console.error("[upsertEmployee] failed:", error);
    return { success: false, error: t("employeeSaveFailed") };
  }
  return { success: true };
}

export async function deleteEmployee(id: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) return { success: false, error: t("orgNotFound") };

  const admin = createAdminClient();
  const { error } = await admin
    .from("org_employees")
    .delete()
    .eq("id", id)
    .eq("org_id", org.id);
  if (error) return { success: false, error: t("deleteFailed") };
  return { success: true };
}

export interface CsvImportResult extends ActionResult {
  added: number;
  skipped: number;
  /** #26.1 — row-level errors, so the user knows which line to fix. */
  rowErrors: { row: number; message: string }[];
}

/**
 * Import a roster from CSV — B2B notes #26, #26.1 and #28.
 *
 * Deduplication is by email: a row whose address is already on the roster is
 * skipped rather than duplicated or overwritten, which is the same rule the
 * gift wizard uses for its own upload (#27).
 *
 * A row missing any required field fails that row and reports its line number;
 * a row missing only date of birth is accepted with a null (#26.1).
 */
export async function importEmployeesFile(file: {
  base64: string;
  name: string;
}): Promise<CsvImportResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  const fail = (error: string): CsvImportResult => ({
    success: false,
    error,
    added: 0,
    skipped: 0,
    rowErrors: [],
  });
  if (!org) return fail(t("orgNotFound"));

  // Every row keeps its line number in the file, so errors point at the row
  // the user actually sees.
  const rows: { row: number; cells: string[] }[] = [];
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(Buffer.from(file.base64, "base64") as unknown as ArrayBuffer);
    } catch {
      return fail(t("employeeFileUnsupported"));
    }
    const sheet = workbook.worksheets[0];
    sheet?.eachRow((row, rowNumber) => {
      const cells: string[] = [];
      for (let col = 1; col <= Math.max(sheet.columnCount, 5); col++) {
        cells.push(cellText(row.getCell(col)));
      }
      rows.push({ row: rowNumber, cells });
    });
  } else if (name.endsWith(".csv")) {
    // A CSV made from the old template still imports; the page offers Excel.
    const lines = Buffer.from(file.base64, "base64").toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
    lines.forEach((line, i) => {
      if (line.trim()) {
        rows.push({ row: i + 1, cells: line.split(",").map((c) => c.trim().replace(/^"|"$/g, "")) });
      }
    });
  } else {
    return fail(t("employeeFileUnsupported"));
  }

  const filled = rows.filter((r) => r.cells.some((c) => c));
  if (filled.length < 2) return fail(t("csvEmpty"));

  const header = filled[0].cells.map((h) => h.replace("*", "").trim().toLowerCase());
  const columnIndex = (...candidates: string[]) =>
    header.findIndex((h) => candidates.some((c) => h.includes(c)));

  const idx = {
    fullName: columnIndex("שם מלא", "full name", "name"),
    email: columnIndex("מייל", "email"),
    department: columnIndex("מחלקה", "department"),
    dateOfBirth: columnIndex("תאריך לידה", "date of birth", "birth"),
    startDate: columnIndex("תאריך תחילת עבודה", "start date", "start"),
  };
  if (idx.fullName < 0 || idx.email < 0) return fail(t("csvHeadersMismatch"));

  const admin = createAdminClient();
  const { data: existing } = await admin
    .from("org_employees")
    .select("email")
    .eq("org_id", org.id);
  const seen = new Set(
    (existing ?? []).map((r: { email: string }) => normaliseEmail(r.email))
  );

  const rowErrors: { row: number; message: string }[] = [];
  const toInsert: Record<string, unknown>[] = [];
  let skipped = 0;

  for (const { row, cells } of filled.slice(1)) {
    const at = (i: number) => (i >= 0 ? (cells[i] ?? "").trim() : "");
    const fullName = at(idx.fullName);
    const email = normaliseEmail(at(idx.email));
    const department = at(idx.department);
    const startDate = at(idx.startDate);
    const dateOfBirth = at(idx.dateOfBirth);

    if (!fullName || !email || !department || !startDate) {
      rowErrors.push({ row, message: t("csvRowMissingRequiredField") });
      continue;
    }
    if (!email.includes("@")) {
      rowErrors.push({ row, message: t("invalidEmailAddress") });
      continue;
    }
    if (seen.has(email)) {
      skipped++;
      continue;
    }

    seen.add(email); // also dedupes repeats inside the same file
    toInsert.push({
      org_id: org.id,
      full_name: fullName,
      email,
      department,
      date_of_birth: parseDate(dateOfBirth),
      start_date: parseDate(startDate),
    });
  }

  if (toInsert.length > 0) {
    const { error } = await admin.from("org_employees").insert(toInsert);
    if (error) {
      console.error("[importEmployeesFile] insert failed:", error);
      return { ...fail(t("employeesSaveFailed")), skipped, rowErrors };
    }
  }

  return { success: true, added: toInsert.length, skipped, rowErrors };
}

/**
 * A spreadsheet cell as text. A date typed into a cell Excel treats as a date
 * comes back as DD/MM/YYYY, the format the template asks for; a pasted email
 * that became a link comes back as its text.
 */
function cellText(cell: ExcelJS.Cell): string {
  const value = cell.value;
  if (value instanceof Date) {
    const d = String(value.getUTCDate()).padStart(2, "0");
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    return `${d}/${m}/${value.getUTCFullYear()}`;
  }
  return String(cell.text ?? "").trim();
}

/** The template's columns, in order; required ones carry a `*`. */
const TEMPLATE_FIELDS = ["fullName", "email", "department", "dateOfBirth", "startDate"] as const;
const REQUIRED_FIELDS = new Set<string>(["fullName", "email", "department", "startDate"]);

/**
 * The upload template (client notes, 2026-09-17): the actual Excel table the
 * organisation fills in — a header row only, so no example row can be
 * imported by mistake, a note on every column saying what goes in it, and
 * every column kept as text so Excel doesn't rewrite DD/MM/YYYY dates.
 */
export async function downloadEmployeeTemplate(): Promise<{ filename: string; base64: string }> {
  const tEmployees = await getTranslations("business.employees");
  const locale = await getLocale();

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Heali";
  const sheet = workbook.addWorksheet(tEmployees("templateSheet"), {
    views: [{ rightToLeft: locale !== "en", state: "frozen", ySplit: 1 }],
  });
  sheet.columns = TEMPLATE_FIELDS.map((field) => ({
    header: `${tEmployees(`templateHeaders.${field}`)}${REQUIRED_FIELDS.has(field) ? "*" : ""}`,
    key: field,
    width: field === "email" ? 32 : 24,
    style: { numFmt: "@" },
  }));

  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  TEMPLATE_FIELDS.forEach((field, i) => {
    const cell = header.getCell(i + 1);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF21544E" } };
    cell.note = tEmployees(`templateNotes.${field}`);
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return {
    filename: "heali-employees-template.xlsx",
    base64: Buffer.from(buffer as ArrayBuffer).toString("base64"),
  };
}

/**
 * Accepts DD/MM/YYYY and DD.MM.YYYY (the formats the template demonstrates)
 * as well as ISO. Returns null for anything unparseable so an optional field
 * degrades to empty rather than failing the row.
 */
function parseDate(value: string): string | null {
  if (!value) return null;
  const dmy = value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().split("T")[0];
}
