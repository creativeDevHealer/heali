"use server";

import { getLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { sendPasswordResetEmail } from "@/lib/auth/auth-email";
import type { Locale } from "@/i18n/request";

/**
 * Patients list — admin requirements, 2026-09 (sections 5 and 8).
 *
 * Each patient is tagged by where they got to: a customer (booked or bought
 * something), someone who registered and never bought anything, or someone
 * who started paying and walked away — the "abandoned cart" the spec asks to
 * flag. An abandoned checkout is a booking that was cancelled before its
 * payment ever completed (CardCom's failure path does exactly that).
 */

export type PatientStage = "customer" | "never_purchased" | "abandoned_checkout";

export interface AdminPatientRow {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  createdAt: string;
  isBlocked: boolean;
  bookings: number;
  packages: number;
  stage: PatientStage;
}

export async function fetchAdminPatients(): Promise<AdminPatientRow[]> {
  await requireAdmin();
  const admin = createAdminClient();
  const [{ data: users }, { data: bookings }, { data: owned }, { data: gifts }, { data: profiles }] =
    await Promise.all([
      admin
        .from("users")
        .select("id, full_name, email, created_at, is_blocked")
        .eq("role", "patient")
        .order("created_at", { ascending: false }),
      admin.from("bookings").select("patient_id, status, payment_status"),
      admin.from("patient_packages").select("patient_id, source"),
      admin.from("package_gifts").select("buyer_id"),
      admin.from("patient_profiles").select("user_id, phone"),
    ]);

  const completedBookings = new Map<string, number>();
  const abandoned = new Map<string, number>();
  for (const b of bookings ?? []) {
    const key = b.patient_id as string;
    const neverPaid =
      b.status === "canceled" && ["pending", "failed"].includes(b.payment_status as string);
    const target = neverPaid ? abandoned : completedBookings;
    target.set(key, (target.get(key) ?? 0) + 1);
  }
  const packages = new Map<string, number>();
  for (const p of owned ?? []) {
    // Bought or received — either way the patient holds a package.
    const key = p.patient_id as string;
    packages.set(key, (packages.get(key) ?? 0) + 1);
  }
  const giftsBought = new Map<string, number>();
  for (const g of gifts ?? []) {
    if (!g.buyer_id) continue;
    const key = g.buyer_id as string;
    giftsBought.set(key, (giftsBought.get(key) ?? 0) + 1);
  }
  const phoneOf = new Map((profiles ?? []).map((p) => [p.user_id as string, (p.phone as string) ?? ""]));

  return (users ?? []).map((u) => {
    const id = u.id as string;
    const bookingCount = completedBookings.get(id) ?? 0;
    const packageCount = packages.get(id) ?? 0;
    const purchased = bookingCount + packageCount + (giftsBought.get(id) ?? 0) > 0;
    return {
      id,
      fullName: (u.full_name as string) ?? "",
      email: (u.email as string) ?? "",
      phone: phoneOf.get(id) ?? "",
      createdAt: u.created_at as string,
      isBlocked: Boolean(u.is_blocked),
      bookings: bookingCount,
      packages: packageCount,
      stage: purchased ? "customer" : (abandoned.get(id) ?? 0) > 0 ? "abandoned_checkout" : "never_purchased",
    };
  });
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Create a patient account from the admin panel (admin requirements 2026-09).
 *
 * The address is marked verified — the Heali team is vouching for it. With no
 * password given, the patient is emailed a link to choose their own, so the
 * team never has to know or pass one on.
 */
export async function createPatientAccount(input: {
  fullName: string;
  email: string;
  phone: string;
  password: string;
}): Promise<{ success: boolean; error?: string; id?: string }> {
  await requireAdmin();
  const t = await getTranslations("adminPanel.patients");
  const fullName = input.fullName.trim();
  const email = input.email.trim().toLowerCase();
  if (fullName.length < 2) return { success: false, error: t("errorName") };
  if (!EMAIL_PATTERN.test(email)) return { success: false, error: t("errorEmail") };
  if (input.password && input.password.length < 8) return { success: false, error: t("errorPassword") };

  const admin = createAdminClient();
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password: input.password || `${crypto.randomUUID()}Aa1!`,
    email_confirm: true,
    user_metadata: { full_name: fullName, role: "patient" },
  });
  if (error || !created.user) {
    if ((error?.message ?? "").toLowerCase().includes("already")) {
      return { success: false, error: t("errorEmailTaken") };
    }
    console.error("[createPatientAccount] auth create failed:", error);
    return { success: false, error: t("errorCreate") };
  }

  const userId = created.user.id;
  const { error: userError } = await admin.from("users").insert({
    id: userId,
    email,
    full_name: fullName,
    role: "patient",
    onboarding_completed: true,
  });
  if (userError) {
    console.error("[createPatientAccount] users insert failed:", userError);
    await admin.auth.admin.deleteUser(userId);
    return { success: false, error: t("errorCreate") };
  }
  await admin
    .from("patient_profiles")
    .upsert({ user_id: userId, phone: input.phone.trim() || null }, { onConflict: "user_id" });

  if (!input.password) {
    await sendPasswordResetEmail(email, (await getLocale()) as Locale);
  }
  return { success: true, id: userId };
}
