"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
import { sendPasswordResetEmail } from "@/lib/auth/auth-email";
import { localeForUser } from "@/lib/email/locale";
import { getTranslations } from "next-intl/server";

interface ActionResult {
  success: boolean;
  error?: string;
}

/**
 * Add a one-off site credit to a patient's wallet. Recorded in the
 * `credits` table with no source booking — admins can reference it
 * later via createdAt + amount.
 */
export async function addCreditToPatient(
  patientId: string,
  amount: number
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  if (!Number.isFinite(amount) || amount <= 0) {
    return { success: false, error: t("invalidAmount") };
  }
  const supabase = createAdminClient();
  const { error } = await supabase.from("credits").insert({
    patient_id: patientId,
    amount: amount.toFixed(2),
    status: "active",
  });
  if (error) return { success: false, error: t("creditGrantFailed") };
  return { success: true };
}

export async function setPatientBlocked(
  patientId: string,
  blocked: boolean
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  await requireAdmin();
  const supabase = createAdminClient();
  const { error } = await supabase
    .from("users")
    .update({ is_blocked: blocked, updated_at: new Date().toISOString() })
    .eq("id", patientId);
  if (error) return { success: false, error: t("statusUpdateFailed") };
  return { success: true };
}

// ── Account management — admin requirements, 2026-09 (section 8) ──────────

/** Email the patient a link to choose a new password. */
export async function sendPatientPasswordReset(patientId: string): Promise<ActionResult> {
  await requireAdmin();
  const tp = await getTranslations("adminPanel.patients");
  const { data: user } = await createAdminClient()
    .from("users")
    .select("email")
    .eq("id", patientId)
    .maybeSingle();
  if (!user?.email) return { success: false, error: tp("errorNotFound") };
  await sendPasswordResetEmail(user.email as string, await localeForUser(patientId));
  return { success: true };
}

/** Set the patient's password directly, e.g. over the phone with them. */
export async function setPatientPassword(patientId: string, password: string): Promise<ActionResult> {
  await requireAdmin();
  const tp = await getTranslations("adminPanel.patients");
  if (password.length < 8) return { success: false, error: tp("errorPassword") };
  const { error } = await createAdminClient().auth.admin.updateUserById(patientId, { password });
  if (error) {
    console.error("[setPatientPassword] failed:", error);
    return { success: false, error: tp("errorUpdate") };
  }
  return { success: true };
}

/**
 * Change the patient's name or email address. The login address changes with
 * it and is marked verified, since the team is making the change.
 */
export async function updatePatientIdentity(
  patientId: string,
  changes: { fullName: string; email: string }
): Promise<ActionResult> {
  await requireAdmin();
  const tp = await getTranslations("adminPanel.patients");
  const fullName = changes.fullName.trim();
  const email = changes.email.trim().toLowerCase();
  if (fullName.length < 2) return { success: false, error: tp("errorName") };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { success: false, error: tp("errorEmail") };

  const admin = createAdminClient();
  const { data: current } = await admin.from("users").select("email").eq("id", patientId).maybeSingle();
  if (!current) return { success: false, error: tp("errorNotFound") };

  if ((current.email as string).toLowerCase() !== email) {
    const { error } = await admin.auth.admin.updateUserById(patientId, {
      email,
      email_confirm: true,
    });
    if (error) {
      const taken = (error.message ?? "").toLowerCase().includes("already");
      return { success: false, error: taken ? tp("errorEmailTaken") : tp("errorUpdate") };
    }
  }

  const { error } = await admin
    .from("users")
    .update({ full_name: fullName, email, updated_at: new Date().toISOString() })
    .eq("id", patientId);
  if (error) return { success: false, error: tp("errorUpdate") };
  return { success: true };
}
