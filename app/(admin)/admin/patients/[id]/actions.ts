"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";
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
