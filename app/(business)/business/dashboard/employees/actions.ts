"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { getTranslations } from "next-intl/server";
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
export async function importEmployeesCsv(csvText: string): Promise<CsvImportResult> {
  const t = await getTranslations("actionErrors");
  const org = await fetchMyOrg();
  if (!org) {
    return { success: false, error: t("orgNotFound"), added: 0, skipped: 0, rowErrors: [] };
  }

  // Strip a BOM if Excel added one, then split on either line ending.
  const text = csvText.replace(/^﻿/, "");
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return {
      success: false,
      error: t("csvEmpty"),
      added: 0,
      skipped: 0,
      rowErrors: [],
    };
  }

  const splitRow = (line: string) => line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
  const header = splitRow(lines[0]).map((h) => h.replace("*", "").trim());

  const columnIndex = (...candidates: string[]) =>
    header.findIndex((h) => candidates.some((c) => h.includes(c)));

  const idx = {
    fullName: columnIndex("שם מלא", "full name", "name"),
    email: columnIndex("מייל", "email"),
    department: columnIndex("מחלקה", "department"),
    dateOfBirth: columnIndex("תאריך לידה", "date of birth", "birth"),
    startDate: columnIndex("תאריך תחילת עבודה", "start date", "start"),
  };

  if (idx.fullName < 0 || idx.email < 0) {
    return {
      success: false,
      error: t("csvHeadersMismatch"),
      added: 0,
      skipped: 0,
      rowErrors: [],
    };
  }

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

  for (let i = 1; i < lines.length; i++) {
    const cells = splitRow(lines[i]);
    const fullName = (cells[idx.fullName] ?? "").trim();
    const email = normaliseEmail(cells[idx.email] ?? "");
    const department = idx.department >= 0 ? (cells[idx.department] ?? "").trim() : "";
    const startDate = idx.startDate >= 0 ? (cells[idx.startDate] ?? "").trim() : "";
    const dateOfBirth = idx.dateOfBirth >= 0 ? (cells[idx.dateOfBirth] ?? "").trim() : "";

    if (!fullName || !email || !department || !startDate) {
      rowErrors.push({ row: i + 1, message: t("csvRowMissingRequiredField") });
      continue;
    }
    if (!email.includes("@")) {
      rowErrors.push({ row: i + 1, message: t("invalidEmailAddress") });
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
      console.error("[importEmployeesCsv] insert failed:", error);
      return {
        success: false,
        error: t("employeesSaveFailed"),
        added: 0,
        skipped,
        rowErrors,
      };
    }
  }

  return { success: true, added: toInsert.length, skipped, rowErrors };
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
