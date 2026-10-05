"use server";

import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { syncLeadToCrm } from "@/lib/crm/gohighlevel";
import { makePatientCompletionSchema } from "@/lib/validations/auth";
import { queueWelcomeEmail } from "@/lib/auth/welcome-email";

interface ActionResult {
  success: boolean;
  error?: string;
}

/** What the completion form sends — the registration form's questions. */
export interface CompleteProfileInput {
  acceptTerms: boolean;
  isOver18: boolean;
  dateOfBirth: string;
  gender: string;
  city: string;
  phone: string;
}

/**
 * Finish a Google sign-up — PRD §5.2 (consent) and §6.1 (personal details).
 *
 * Google hands over a name, an email and a photo, and nothing else, so an
 * account made through it has never agreed to the Terms of Use and Privacy
 * Policy, confirmed its age, or given the details registration asks for. The
 * callback leaves it unfinished (`onboarding_completed = false`) and middleware
 * holds it on /complete-profile until this has run.
 *
 * Everything is validated again here with the registration form's own rules,
 * and written through the service role: signed-in users can't set consent or
 * the onboarding flag themselves (db/migrations/2026-10-security.sql).
 */
export async function completePatientProfile(input: CompleteProfileInput): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const tComplete = await getTranslations("securityPlus.completeProfile");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: t("notSignedIn") };

  const rl = await checkRateLimit({
    bucket: "complete-profile",
    max: 10,
    windowSeconds: 60,
    identifier: user.id,
  });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const tValidation = await getTranslations("validation");
  const parsed = makePatientCompletionSchema(tValidation).safeParse(input);
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? tComplete("saveFailed") };
  }
  const values = parsed.data;

  const admin = createAdminClient();
  const { data: account, error: accountError } = await admin
    .from("users")
    .select("role, full_name, email, onboarding_completed")
    .eq("id", user.id)
    .maybeSingle();
  if (accountError) {
    console.error("[completePatientProfile] reading the account failed:", accountError.message);
    return { success: false, error: tComplete("saveFailed") };
  }
  if (!account || account.role !== "patient") return { success: false, error: t("noPermission") };

  const now = new Date().toISOString();
  const phone = values.phone.trim();

  const { error: profileError } = await admin.from("patient_profiles").upsert(
    {
      user_id: user.id,
      date_of_birth: values.dateOfBirth,
      gender: values.gender,
      city: values.city,
      phone,
      updated_at: now,
    },
    { onConflict: "user_id" }
  );
  if (profileError) {
    console.error("[completePatientProfile] saving the details failed:", profileError.message);
    return { success: false, error: tComplete("saveFailed") };
  }

  // Consent is stamped because the box arrived ticked — the schema refuses
  // anything but `true` — and only the first time, so the timestamp keeps
  // meaning "first agreed" (as on the login form).
  if (values.acceptTerms === true) {
    const { error: consentError } = await admin
      .from("users")
      .update({ terms_accepted_at: now })
      .eq("id", user.id)
      .is("terms_accepted_at", null);
    if (consentError) {
      console.error("[completePatientProfile] recording consent failed:", consentError.message);
      return { success: false, error: tComplete("saveFailed") };
    }
  }

  const { error: userError } = await admin
    .from("users")
    .update({ onboarding_completed: true, updated_at: now })
    .eq("id", user.id);
  if (userError) {
    console.error("[completePatientProfile] finishing the account failed:", userError.message);
    return { success: false, error: t("registrationCompleteFailed") };
  }

  // Privacy Policy §12.2 — a new patient goes to the CRM, as an email sign-up
  // does. Sent when the registration actually completes (not on a re-save),
  // now that the consent covering it is on record. Queued after the response;
  // never affects the action.
  if (!account.onboarding_completed) {
    syncLeadToCrm(
      "patient_signup",
      {
        email: (account.email as string | null) ?? user.email ?? null,
        fullName: (account.full_name as string | null) ?? null,
        phone,
        city: values.city,
      },
      { signup_method: "google" }
    );
    // Client notes 2026-10-04 — a Google sign-up got no email at all; this
    // is its "registration complete" mail (once per account).
    queueWelcomeEmail(user.id);
  }

  return { success: true };
}
