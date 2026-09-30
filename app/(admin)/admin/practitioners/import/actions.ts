"use server";

import ExcelJS from "exceljs";
import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { sendTherapistWelcomeEmail } from "@/lib/auth/auth-email";
import { resolveCity } from "@/lib/constants/israel-cities";
import { inngest } from "@/lib/inngest/client";
import type { Locale } from "@/i18n/request";

/**
 * Bulk therapist import from Excel — admin requirements 2026-09 (section 7:
 * "developer defines an Excel template with the data needed for therapist
 * onboarding; admin uploads it and therapists are added in bulk").
 *
 * Every row becomes a complete, approved therapist: a login (verified, with a
 * welcome email inviting them to choose a password), a profile, and an
 * approved treatment-type block per treatment type, carrying the specialties
 * listed for it. Imported therapists skip the certificate-and-invoices
 * requirement of self-registration: the Heali team is the one vouching.
 *
 * Client, 2026-09-16 — the move of hundreds of existing therapists: the file
 * can also carry specialties (so specialist packages reach them at once),
 * whether they take part in the packages model, and a link to their photo.
 * A photo is downloaded into Heali's own storage and the profile goes live
 * straight away; without one it stays off the site until a photo is added —
 * the same publication rule as every other therapist (#53).
 *
 * Nothing is written on a dry run, so the page can show every problem in the
 * file before anything is created. Creation runs in small batches the page
 * sends one after another (`onlyRows`), so a list of hundreds never has to
 * fit into one request. A row that fails is skipped; the rest go in.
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
  "specialties",
  "price",
  "packageModel",
  "bio",
  "languages",
  "protectedSpace",
  "photoUrl",
] as const;
type Field = (typeof FIELDS)[number];
const REQUIRED: Field[] = ["fullName", "email", "phone", "cities", "domains", "price"];
/** Rows per file. The file is checked in one go; creation is batched by the page. */
const MAX_ROWS = 1000;
/** Addresses per "already registered?" lookup, so the request stays short. */
const EMAIL_LOOKUP_CHUNK = 100;
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_TIMEOUT_MS = 20_000;
const PHOTO_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export interface ImportRowResult {
  row: number;
  name: string;
  email: string;
  status: "ok" | "error" | "created";
  messages: string[];
  /** Created, but something optional didn't work — the photo or the welcome email. */
  warnings?: string[];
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

/**
 * The address of the image itself. Share links from Google Drive and Dropbox
 * open a viewer page, not the file, so they are turned into direct downloads.
 * Only https links are accepted.
 */
function directPhotoUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.hostname === "drive.google.com") {
    const id = url.pathname.match(/\/file\/d\/([^/]+)/)?.[1] ?? url.searchParams.get("id");
    if (id) return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
  }
  if (url.hostname === "dropbox.com" || url.hostname.endsWith(".dropbox.com")) {
    url.searchParams.delete("dl");
    url.searchParams.set("raw", "1");
  }
  return url.toString();
}

/**
 * Downloads a therapist's photo into Heali's own storage, where the upload
 * button would have put it — so it can't break when the original link does.
 * Null when it can't be fetched, isn't an image, or is too large.
 */
async function importPhoto(userId: string, url: string): Promise<{ publicUrl: string; path: string } | null> {
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS) });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const ext = PHOTO_TYPES[type];
    if (!ext) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length === 0 || buffer.length > PHOTO_MAX_BYTES) return null;

    const path = `${userId}/avatar.${ext}`;
    const admin = createAdminClient();
    const { error } = await admin.storage
      .from("avatars")
      .upload(path, buffer, { contentType: type === "image/jpg" ? "image/jpeg" : type, upsert: true });
    if (error) {
      console.error("[importPractitioners] photo upload failed:", error.message);
      return null;
    }
    return { publicUrl: admin.storage.from("avatars").getPublicUrl(path).data.publicUrl, path };
  } catch (err) {
    console.error("[importPractitioners] photo download failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Which of these addresses already have a Heali account — looked up in chunks. */
async function registeredEmails(emails: string[]): Promise<Set<string>> {
  const admin = createAdminClient();
  const taken = new Set<string>();
  const unique = [...new Set(emails.filter(Boolean))];
  for (let i = 0; i < unique.length; i += EMAIL_LOOKUP_CHUNK) {
    const { data } = await admin
      .from("users")
      .select("email")
      .in("email", unique.slice(i, i + EMAIL_LOOKUP_CHUNK));
    for (const u of data ?? []) taken.add((u.email as string).toLowerCase());
  }
  return taken;
}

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
    width: f === "bio" ? 40 : f === "photoUrl" ? 36 : 20,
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
    specialties: t("exampleSpecialties"),
    price: 250,
    packageModel: t("exampleYes"),
    bio: t("exampleBio"),
    languages: t("exampleLanguages"),
    protectedSpace: t("exampleYes"),
    photoUrl: "https://example.com/dana-cohen.jpg",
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

/**
 * `commit: false` checks the whole file. `commit: true` creates therapists —
 * only the sheet rows listed in `onlyRows` when given, which is how the page
 * sends a large file in batches.
 */
export async function importPractitioners(
  base64: string,
  commit: boolean,
  onlyRows?: number[]
): Promise<ImportResult> {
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
        if (!col) return [f, ""];
        const cell = row.getCell(col);
        // A pasted photo address often becomes a hyperlink cell whose visible
        // text isn't the address itself.
        const link = f === "photoUrl" && typeof cell.hyperlink === "string" ? cell.hyperlink : "";
        return [f, String(link || cell.text || "").trim()];
      })
    ) as Record<Field, string>;
    if (FIELDS.some((f) => values[f])) parsed.push({ row: rowNumber, values });
  });
  if (parsed.length === 0) return { success: false, error: t("errorEmpty"), rows: [], created: 0 };
  if (parsed.length > MAX_ROWS) {
    return { success: false, error: t("errorTooMany", { max: MAX_ROWS }), rows: [], created: 0 };
  }

  // A batch only checks — and creates — its own rows.
  const wanted = commit && onlyRows ? new Set(onlyRows) : null;
  const scope = wanted ? parsed.filter((p) => wanted.has(p.row)) : parsed;

  // ── Validate every row against the platform ────────────────────────
  const [{ data: domains }, { data: specialties }, taken] = await Promise.all([
    admin.from("treatment_domains").select("id, name, name_en").eq("is_active", true),
    admin.from("specialties").select("id, name, name_en, domain_id").eq("is_active", true),
    registeredEmails(scope.map((p) => p.values.email.toLowerCase())),
  ]);
  const domainByName = new Map<string, string>();
  for (const d of domains ?? []) {
    domainByName.set((d.name as string).trim().toLowerCase(), d.id as string);
    if (d.name_en) domainByName.set((d.name_en as string).trim().toLowerCase(), d.id as string);
  }
  const specialtyByName = new Map<string, { id: string; domainId: string }>();
  for (const s of specialties ?? []) {
    const entry = { id: s.id as string, domainId: s.domain_id as string };
    specialtyByName.set((s.name as string).trim().toLowerCase(), entry);
    if (s.name_en) specialtyByName.set((s.name_en as string).trim().toLowerCase(), entry);
  }
  const seenInFile = new Set<string>();

  const plans = scope.map(({ row, values }) => {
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

    const specialtyPicks = new Map<string, { id: string; domainId: string }>();
    for (const name of splitList(values.specialties)) {
      const specialty = specialtyByName.get(name.toLowerCase());
      if (specialty) specialtyPicks.set(specialty.id, specialty);
      else messages.push(t("errorSpecialty", { name }));
    }
    // A specialty belongs to one treatment type; listing the specialty is
    // enough to offer that type too.
    for (const s of specialtyPicks.values()) {
      if (!domainIds.includes(s.domainId)) domainIds.push(s.domainId);
    }

    const price = Number(values.price.replace(/[^\d.]/g, ""));
    if (values.price && (!Number.isFinite(price) || price <= 0)) messages.push(t("errorPrice"));

    const photoUrl = values.photoUrl ? directPhotoUrl(values.photoUrl) : null;
    if (values.photoUrl && !photoUrl) messages.push(t("errorPhotoUrl"));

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
      specialties: [...specialtyPicks.values()],
      price,
      packageModel: YES.has(values.packageModel.toLowerCase()),
      photoUrl,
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
    const warnings: string[] = [];

    // The photo first, so the profile can be created live in one step.
    const photo = plan.photoUrl ? await importPhoto(userId, plan.photoUrl) : null;
    if (plan.photoUrl && !photo) warnings.push(t("warnPhoto"));

    const rollback = async () => {
      if (photo) await admin.storage.from("avatars").remove([photo.path]);
      await admin.from("users").delete().eq("id", userId);
      await admin.auth.admin.deleteUser(userId);
    };

    const { error: userError } = await admin.from("users").insert({
      id: userId,
      email: plan.email,
      full_name: fullName,
      role: "practitioner",
      onboarding_completed: true,
      ...(photo ? { profile_photo_url: photo.publicUrl } : {}),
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
        specialty_ids: plan.specialties.map((s) => s.id),
        price: plan.price,
        package_model_enabled: plan.packageModel,
        // Agreement §3 — an admin importing a package therapist is approving the track.
        package_track_approved: plan.packageModel,
        bio: plan.values.bio || null,
        languages: splitList(plan.values.languages),
        verification_status: "approved",
        profile_photo_url: photo?.publicUrl ?? null,
        // Live at once with a photo; otherwise once one is added (#53).
        is_publicly_visible: Boolean(photo),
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

    // The discovery gender filter reads the profile column. Written on its own
    // so an import still works before the 2026-10 discovery migration adds it.
    if (plan.gender) {
      const { error: genderError } = await admin
        .from("practitioner_profiles")
        .update({ gender: plan.gender })
        .eq("id", profile.id);
      if (genderError) console.error("[importPractitioners] gender not saved:", genderError.message);
    }

    const { error: blocksError } = await admin.from("practitioner_treatment_types").insert(
      plan.domainIds.map((domainId) => ({
        practitioner_id: profile.id,
        domain_id: domainId,
        price: plan.price,
        specialty_ids: plan.specialties.filter((s) => s.domainId === domainId).map((s) => s.id),
        custom_specialty_names: [],
        invoice_urls: [],
        status: "approved",
      }))
    );
    if (blocksError) console.error("[importPractitioners] treatment types insert failed:", blocksError);

    // #55 — the same background cutout an uploaded therapist photo gets.
    if (photo) {
      try {
        await inngest.send({ name: "practitioner/photo.uploaded", data: { userId, path: photo.path } });
      } catch (err) {
        console.error("[importPractitioners] photo job not queued:", err);
      }
    }

    // Their way in: a welcome email with a link to choose their password.
    const emailed = await sendTherapistWelcomeEmail(plan.email, fullName, "he");
    if (!emailed) warnings.push(t("warnEmail"));

    created += 1;
    results.push({ ...base, status: "created", messages: [], ...(warnings.length ? { warnings } : {}) });
  }

  return { success: true, rows: results, created };
}
