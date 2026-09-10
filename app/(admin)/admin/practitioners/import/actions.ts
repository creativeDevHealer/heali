"use server";

import ExcelJS from "exceljs";
import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { sendPasswordResetEmail } from "@/lib/auth/auth-email";
import { resolveCity } from "@/lib/constants/israel-cities";
import type { Locale } from "@/i18n/request";

/**
 * Bulk therapist import from Excel — admin requirements 2026-09 (section 7:
 * "developer defines an Excel template with the data needed for therapist
 * onboarding; admin uploads it and therapists are added in bulk").
 *
 * Every row becomes a complete, approved therapist: a login (verified, with an
 * email inviting them to choose a password), a profile, and an approved
 * treatment-type block per treatment type. The profile stays off the public
 * site until it has a photo — the same publication rule as every other
 * therapist (#53). Imported therapists skip the certificate-and-invoices
 * requirement of self-registration: the Heali team is the one vouching.
 *
 * Nothing is written on a dry run, so the page can show every problem in the
 * file before anything is created. A row that fails is skipped; the rest go in.
 */

const FIELDS = [
  "fullName",
  "email",
  "phone",
  "gender",
  "cities",
  "address",
  "homeVisits",
  "domains",
  "price",
  "bio",
  "languages",
  "protectedSpace",
] as const;
type Field = (typeof FIELDS)[number];
const REQUIRED: Field[] = ["fullName", "email", "phone", "cities", "domains", "price"];
const MAX_ROWS = 500;

export interface ImportRowResult {
  row: number;
  name: string;
  email: string;
  status: "ok" | "error" | "created";
  messages: string[];
}

export interface ImportResult {
  success: boolean;
  error?: string;
  rows: ImportRowResult[];
  created: number;
}

async function headerLabels(): Promise<Record<Field, { he: string; en: string }>> {
  const [he, en] = await Promise.all([
    getTranslations({ locale: "he", namespace: "adminPanel.import.columns" }),
    getTranslations({ locale: "en", namespace: "adminPanel.import.columns" }),
  ]);
  return Object.fromEntries(FIELDS.map((f) => [f, { he: he(f), en: en(f) }])) as Record<
    Field,
    { he: string; en: string }
  >;
}

const normaliseHeader = (h: string) => h.replace(/\*/g, "").trim().toLowerCase();
const YES = new Set(["כן", "yes", "y", "true", "1", "v", "✓"]);
const splitList = (value: string) =>
  value
    .split(/[,;\n]/)
    .map((v) => v.trim())
    .filter(Boolean);

/** The template, in the admin's language, with one example row. */
export async function downloadPractitionerTemplate(): Promise<{ filename: string; base64: string }> {
  await requireAdmin();
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations("adminPanel.import");
  const labels = await headerLabels();

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(t("sheetName"), { views: [{ rightToLeft: locale !== "en" }] });
  sheet.columns = FIELDS.map((f) => ({
    header: `${labels[f][locale === "en" ? "en" : "he"]}${REQUIRED.includes(f) ? "*" : ""}`,
    key: f,
    width: f === "bio" ? 40 : 20,
  }));
  sheet.getRow(1).font = { bold: true };
  sheet.addRow({
    fullName: t("exampleName"),
    email: "therapist@example.com",
    phone: "0501234567",
    gender: t("exampleGender"),
    cities: t("exampleCities"),
    address: t("exampleAddress"),
    homeVisits: t("exampleNo"),
    domains: t("exampleDomains"),
    price: 250,
    bio: t("exampleBio"),
    languages: t("exampleLanguages"),
    protectedSpace: t("exampleYes"),
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return {
    filename: "heali-therapists-template.xlsx",
    base64: Buffer.from(buffer as ArrayBuffer).toString("base64"),
  };
}

interface ParsedRow {
  row: number;
  values: Record<Field, string>;
}

export async function importPractitioners(base64: string, commit: boolean): Promise<ImportResult> {
  await requireAdmin();
  const t = await getTranslations("adminPanel.import");
  const labels = await headerLabels();
  const admin = createAdminClient();

  // ── Read the sheet ─────────────────────────────────────────────────
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(base64, "base64") as unknown as ArrayBuffer);
  } catch {
    return { success: false, error: t("errorFile"), rows: [], created: 0 };
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) return { success: false, error: t("errorFile"), rows: [], created: 0 };

  // Headers are matched in either language, so a template downloaded in
  // English still imports for a Hebrew admin and vice versa.
  const columnOf = new Map<Field, number>();
  sheet.getRow(1).eachCell((cell, col) => {
    const header = normaliseHeader(cell.text ?? "");
    const field = FIELDS.find(
      (f) => normaliseHeader(labels[f].he) === header || normaliseHeader(labels[f].en) === header
    );
    if (field) columnOf.set(field, col);
  });
  const missingColumns = REQUIRED.filter((f) => !columnOf.has(f));
  if (missingColumns.length > 0) {
    return {
      success: false,
      error: t("errorColumns", { columns: missingColumns.map((f) => labels[f].he).join(", ") }),
      rows: [],
      created: 0,
    };
  }

  const parsed: ParsedRow[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const values = Object.fromEntries(
      FIELDS.map((f) => {
        const col = columnOf.get(f);
        return [f, col ? String(row.getCell(col).text ?? "").trim() : ""];
      })
    ) as Record<Field, string>;
    if (FIELDS.some((f) => values[f])) parsed.push({ row: rowNumber, values });
  });
  if (parsed.length === 0) return { success: false, error: t("errorEmpty"), rows: [], created: 0 };
  if (parsed.length > MAX_ROWS) {
    return { success: false, error: t("errorTooMany", { max: MAX_ROWS }), rows: [], created: 0 };
  }

  // ── Validate every row against the platform ────────────────────────
  const [{ data: domains }, { data: existingUsers }] = await Promise.all([
    admin.from("treatment_domains").select("id, name, name_en").eq("is_active", true),
    admin
      .from("users")
      .select("email")
      .in("email", parsed.map((p) => p.values.email.toLowerCase()).filter(Boolean)),
  ]);
  const domainByName = new Map<string, string>();
  for (const d of domains ?? []) {
    domainByName.set((d.name as string).trim().toLowerCase(), d.id as string);
    if (d.name_en) domainByName.set((d.name_en as string).trim().toLowerCase(), d.id as string);
  }
  const taken = new Set((existingUsers ?? []).map((u) => (u.email as string).toLowerCase()));
  const seenInFile = new Set<string>();

  const plans = parsed.map(({ row, values }) => {
    const messages: string[] = [];
    for (const f of REQUIRED) if (!values[f]) messages.push(t("errorRequired", { field: labels[f].he }));

    const email = values.email.toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) messages.push(t("errorEmail"));
    if (email && taken.has(email)) messages.push(t("errorEmailTaken"));
    if (email && seenInFile.has(email)) messages.push(t("errorDuplicate"));
    seenInFile.add(email);

    const phone = values.phone.replace(/[^\d+]/g, "");
    if (values.phone && phone.replace(/\D/g, "").length < 9) messages.push(t("errorPhone"));

    const cities: string[] = [];
    for (const city of splitList(values.cities)) {
      const canonical = resolveCity(city);
      if (canonical) cities.push(canonical);
      else messages.push(t("errorCity", { city }));
    }

    const domainIds: string[] = [];
    for (const name of splitList(values.domains)) {
      const id = domainByName.get(name.toLowerCase());
      if (id) domainIds.push(id);
      else messages.push(t("errorDomain", { name }));
    }

    const price = Number(values.price.replace(/[^\d.]/g, ""));
    if (values.price && (!Number.isFinite(price) || price <= 0)) messages.push(t("errorPrice"));

    const genderRaw = values.gender.toLowerCase();
    const gender = ["זכר", "male", "m"].includes(genderRaw)
      ? "male"
      : ["נקבה", "female", "f"].includes(genderRaw)
        ? "female"
        : null;

    return {
      row,
      values,
      email,
      phone,
      cities: [...new Set(cities)],
      domainIds: [...new Set(domainIds)],
      price,
      gender,
      messages,
    };
  });

  if (!commit) {
    return {
      success: true,
      rows: plans.map((p) => ({
        row: p.row,
        name: p.values.fullName,
        email: p.email,
        status: p.messages.length === 0 ? "ok" : "error",
        messages: p.messages,
      })),
      created: 0,
    };
  }

  // ── Create ─────────────────────────────────────────────────────────
  const results: ImportRowResult[] = [];
  let created = 0;
  for (const plan of plans) {
    const base = { row: plan.row, name: plan.values.fullName, email: plan.email };
    if (plan.messages.length > 0) {
      results.push({ ...base, status: "error", messages: plan.messages });
      continue;
    }

    const fullName = plan.values.fullName.trim();
    const { data: authData, error: authError } = await admin.auth.admin.createUser({
      email: plan.email,
      password: `${crypto.randomUUID()}Aa1!`,
      email_confirm: true,
      user_metadata: { full_name: fullName, role: "practitioner", ...(plan.gender ? { gender: plan.gender } : {}) },
    });
    if (authError || !authData.user) {
      const takenNow = (authError?.message ?? "").toLowerCase().includes("already");
      results.push({ ...base, status: "error", messages: [takenNow ? t("errorEmailTaken") : t("errorCreate")] });
      continue;
    }
    const userId = authData.user.id;

    const rollback = async () => {
      await admin.from("users").delete().eq("id", userId);
      await admin.auth.admin.deleteUser(userId);
    };

    const { error: userError } = await admin.from("users").insert({
      id: userId,
      email: plan.email,
      full_name: fullName,
      role: "practitioner",
      onboarding_completed: true,
    });
    if (userError) {
      await rollback();
      results.push({ ...base, status: "error", messages: [t("errorCreate")] });
      continue;
    }

    const address = plan.values.address.trim();
    const { data: profile, error: profileError } = await admin
      .from("practitioner_profiles")
      .insert({
        user_id: userId,
        display_name: fullName,
        phone: plan.phone,
        city: plan.cities[0],
        clinic_cities: plan.cities,
        clinic_addresses: address ? [`${plan.cities[0]} - ${address}`, ...plan.cities.slice(1)] : plan.cities,
        home_visits: YES.has(plan.values.homeVisits.toLowerCase()),
        domain_ids: plan.domainIds,
        price: plan.price,
        bio: plan.values.bio || null,
        languages: splitList(plan.values.languages),
        verification_status: "approved",
        // Published once a photo is added (#53).
        is_publicly_visible: false,
        qr_code_url: crypto.randomUUID(),
        onboarding_step: 10,
        // Only sent when set, so an import works before the column's migration.
        ...(YES.has(plan.values.protectedSpace.toLowerCase()) ? { has_protected_space: true } : {}),
      })
      .select("id")
      .single();
    if (profileError || !profile) {
      console.error("[importPractitioners] profile insert failed:", profileError);
      await rollback();
      results.push({ ...base, status: "error", messages: [t("errorCreate")] });
      continue;
    }

    const { error: blocksError } = await admin.from("practitioner_treatment_types").insert(
      plan.domainIds.map((domainId) => ({
        practitioner_id: profile.id,
        domain_id: domainId,
        price: plan.price,
        specialty_ids: [],
        custom_specialty_names: [],
        invoice_urls: [],
        status: "approved",
      }))
    );
    if (blocksError) console.error("[importPractitioners] treatment types insert failed:", blocksError);

    // Their way in: a link to choose their own password.
    await sendPasswordResetEmail(plan.email, "he");
    created += 1;
    results.push({ ...base, status: "created", messages: [] });
  }

  return { success: true, rows: results, created };
}
