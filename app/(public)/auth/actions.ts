"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { publicSiteUrl } from "@/lib/site-url";
import { insertUserRow } from "@/lib/auth/orphaned-email";
import { findAuthUserByEmail, findAuthUserViaProfile } from "@/lib/auth/account-lookup";
import { queueWelcomeEmail } from "@/lib/auth/welcome-email";
import { ORG_HOME, isOrgMember } from "@/lib/business/membership";
import { checkRateLimit } from "@/lib/rate-limit";
import { SESSION_ONLY_COOKIE } from "@/lib/supabase/session-cookie";
import { isKnownCity } from "@/lib/constants/israel-cities";
import { sendPasswordResetEmail, sendVerificationCode } from "@/lib/auth/auth-email";
import { LOCALE_COOKIE, LOCALES, type Locale } from "@/i18n/request";
import { getLocale, getTranslations } from "next-intl/server";
import { saveClinicLocations } from "@/lib/maps/clinic-locations";
import { syncLeadToCrm } from "@/lib/crm/gohighlevel";

interface ActionResult {
  success: boolean;
  error?: string;
  needsVerification?: boolean;
  canResume?: boolean;
  /**
   * False when the account was created but its verification code couldn't be
   * sent — the code screen then says so and points at "send again" instead of
   * leaving them waiting for a mail that isn't coming (client notes 2026-10-04).
   */
  codeSent?: boolean;
}

/**
 * The language this brand-new account should be mailed in.
 *
 * Registration is the one moment a signed-out language choice can be pinned to
 * a person. The toggle writes `users.locale` only for someone already signed
 * in, so without this someone who browsed and registered in English would keep
 * receiving Hebrew mail — verification, booking, approval — until they happened
 * to toggle the language again while logged in.
 *
 * Null when nothing was chosen, which the email resolver reads as Hebrew, and
 * which keeps "never chose" distinguishable from an explicit Hebrew choice.
 */
async function signupLocale(): Promise<Locale | null> {
  const stored = (await cookies()).get(LOCALE_COOKIE)?.value;
  return stored && (LOCALES as readonly string[]).includes(stored) ? (stored as Locale) : null;
}

/**
 * Recover an orphan unconfirmed auth user so a fresh signup can proceed.
 * Returns true when we found-and-deleted the orphan (caller should retry the
 * signup). Returns false when no orphan was found, OR the orphan IS confirmed
 * (a real duplicate — caller should surface the duplicate-email error).
 *
 * The "orphan" scenarios this handles:
 *   - auth.users has the email, email_confirmed_at IS NULL — abandoned signup
 *   - public.users may or may not have a mirror row; we delete both to be safe
 */
async function recoverOrphanUnconfirmedAuthUser(
  admin: ReturnType<typeof createAdminClient>,
  email: string
): Promise<boolean> {
  try {
    // Found through the users row, then by paging every account — it used to
    // look at the first 200 only, so past that an abandoned sign-up was
    // reported as "already registered" forever (client notes 2026-10-04).
    const orphan = await findAuthUserByEmail(admin, email);
    if (!orphan) return false;
    if (orphan.email_confirmed_at) return false; // genuine confirmed user — don't delete
    // Drop the public.users mirror first (FKs cascade from auth.users delete
    // for some tables but not all — be explicit).
    await admin.from("users").delete().eq("id", orphan.id);
    await admin.auth.admin.deleteUser(orphan.id);
    return true;
  } catch (err) {
    console.error("[recoverOrphanUnconfirmedAuthUser] failed:", err);
    return false;
  }
}

export type EmailAvailability = "available" | "taken" | "unknown";

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Client notes 2026-10-04 — say an address is already registered as soon as
 * it's typed (the registration forms check it after a pause), not only once
 * the whole form has been filled in and sent.
 *
 * It tells nothing registration doesn't already: registering with a confirmed
 * address answers "already registered", and an unconfirmed one is recovered by
 * registration (recoverOrphanUnconfirmedAuthUser), so it reads as available
 * here too. Throttled per IP far below what sweeping a list of addresses would
 * need; throttled or unsure, it answers "unknown" and the form shows nothing —
 * submitting still gives the definitive answer.
 */
export async function checkEmailAvailability(email: string): Promise<{ status: EmailAvailability }> {
  const address = email.trim();
  if (address.length > 254 || !EMAIL_SHAPE.test(address)) return { status: "unknown" };
  const rl = await checkRateLimit({ bucket: "auth-email-check", max: 20, windowSeconds: 300 });
  if (!rl.success) return { status: "unknown" };

  try {
    const account = await findAuthUserViaProfile(createAdminClient(), address);
    return { status: account?.email_confirmed_at ? "taken" : "available" };
  } catch (err) {
    console.error("[checkEmailAvailability] lookup failed:", err);
    return { status: "unknown" };
  }
}

export async function signIn(
  email: string,
  password: string,
  options: { remember?: boolean; acceptedTerms?: boolean } = {}
): Promise<ActionResult & { redirectTo?: string }> {
  const t = await getTranslations("actionErrors");
  const tAuth = await getTranslations("auth");
  // 5 attempts / minute per IP for login — blunts credential stuffing.
  const rl = await checkRateLimit({ bucket: "auth-signin", max: 5, windowSeconds: 60 });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  // "Remember me" (lib/supabase/session-cookie.ts). The marker is set before
  // signing in, and the client below is told directly, so the session cookies
  // written by this very sign-in already follow the choice.
  const remember = options.remember ?? true;
  const cookieStore = await cookies();
  if (remember) {
    cookieStore.delete(SESSION_ONLY_COOKIE);
  } else {
    cookieStore.set(SESSION_ONLY_COOKIE, "1", {
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
  }

  const supabase = await createClient({ sessionOnly: !remember });

  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    if (error.message.includes("Invalid login")) {
      return { success: false, error: tAuth("errorInvalidCredentials") };
    }
    if (error.message.includes("Email not confirmed")) {
      // The login page sends a fresh code and moves them to the code screen —
      // an account stuck unverified because the first email never arrived
      // can still be finished.
      return { success: false, error: tAuth("errorEmailNotVerified"), needsVerification: true };
    }
    return { success: false, error: error.message };
  }

  // Fetch role to determine redirect
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const { data: profile } = await supabase
      .from("users")
      .select("role, onboarding_completed, is_blocked")
      .eq("id", user.id)
      .single();

    // Blocked accounts cannot establish a session.
    if (profile?.is_blocked) {
      await supabase.auth.signOut();
      return { success: false, error: t("accountBlocked") };
    }

    // Consent ticked on the login form. Recorded the first time only, so the
    // timestamp keeps meaning "first agreed".
    if (options.acceptedTerms) {
      await createAdminClient()
        .from("users")
        .update({ terms_accepted_at: new Date().toISOString() })
        .eq("id", user.id)
        .is("terms_accepted_at", null);
    }

    if (profile?.role === "admin") {
      return { success: true, redirectTo: "/admin" };
    } else if (profile?.role === "practitioner") {
      if (!profile.onboarding_completed) {
        return { success: true, redirectTo: "/practitioner-onboarding" };
      }
      return { success: true, redirectTo: "/dashboard" };
    } else if (profile?.role === "patient") {
      // A Google sign-up that never finished registering (no consent or
      // personal details yet) finishes it first — PRD §5.2, §6.1.
      if (!profile.onboarding_completed) {
        return { success: true, redirectTo: "/complete-profile" };
      }
      // An organisation signs in with an ordinary account; its home is its own
      // employee management page (client notes, 2026-09-17).
      if (await isOrgMember(user.id)) {
        return { success: true, redirectTo: ORG_HOME };
      }
      // Patient's home is the /home dashboard, not the public landing ("/").
      return { success: true, redirectTo: "/home" };
    }
  }

  return { success: true, redirectTo: "/" };
}

/** Personal details collected at registration — patient notes #12. */
export interface PatientRegistrationDetails {
  dateOfBirth: string;
  gender: "male" | "female" | "other";
  city: string;
  phone: string;
}

/**
 * The consent box on a registration form — PRD §5.2. Sent as its own value and
 * checked here: `terms_accepted_at` is stamped only because this said `true`,
 * never on the strength of the form having been submitted.
 */
export interface RegistrationConsent {
  acceptedTerms: boolean;
}

/** The refusal for a registration that arrived without consent, or null. */
async function consentProblem(consent: RegistrationConsent | undefined): Promise<string | null> {
  if (consent?.acceptedTerms === true) return null;
  return (await getTranslations("validation"))("acceptTermsRequired");
}

/**
 * Write the patient's personal details and mark onboarding done.
 *
 * #13 deleted the /onboarding personal-details and photo screens, so the
 * registration form is now the only place these are captured — which also means
 * there is no later step left to complete. Flagging onboarding_completed here
 * keeps middleware from bouncing the patient back into a flow that no longer
 * has anything to ask them.
 */
async function savePatientRegistrationDetails(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  details: PatientRegistrationDetails
): Promise<string | null> {
  const { error: profileError } = await admin.from("patient_profiles").upsert(
    {
      user_id: userId,
      date_of_birth: details.dateOfBirth,
      gender: details.gender,
      city: details.city,
      phone: details.phone,
    },
    { onConflict: "user_id" }
  );
  if (profileError) return profileError.message;

  const { error: userError } = await admin
    .from("users")
    .update({ onboarding_completed: true, updated_at: new Date().toISOString() })
    .eq("id", userId);
  return userError?.message ?? null;
}

export async function signUpPatient(
  fullName: string,
  email: string,
  password: string,
  details: PatientRegistrationDetails,
  consent: RegistrationConsent
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const noConsent = await consentProblem(consent);
  if (noConsent) return { success: false, error: noConsent };
  // 3 signups / 5 min per IP — light enough not to bother real users,
  // stops scripted abuse.
  const rl = await checkRateLimit({ bucket: "auth-signup", max: 3, windowSeconds: 300 });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  // The form only offers listed cities; checked again here because the city is
  // what matches a patient to nearby therapists.
  if (!isKnownCity(details.city)) {
    return { success: false, error: (await getTranslations("validation"))("selectCityFromList") };
  }

  const admin = createAdminClient();
  // Captured before the account exists so the very first mail we send — the
  // verification one — can already be in the language they signed up in.
  const chosenLocale = await signupLocale();

  // NOTE: we used to pre-check `public.users` here and short-circuit when a
  // row existed. That false-positived on orphan rows from earlier signups
  // that never completed verification — the row was in public.users but the
  // corresponding auth.users entry was unconfirmed (or even missing), so the
  // user couldn't sign up AND couldn't log in. We now let Supabase be the
  // source of truth, and on "already registered" we try to recover stale
  // unconfirmed rows so the user isn't permanently locked out by their own
  // earlier abandonment.

  // Use admin API — still requires email verification
  const { data: authData, error: authError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: false, // Require email verification
    user_metadata: { full_name: fullName, role: "patient" },
  });

  if (authError) {
    const msg = (authError.message ?? "").toLowerCase();
    // RATE LIMIT — Supabase's own per-IP / per-project signup throttle.
    // This is NOT a duplicate; surface it as such instead of misclassifying.
    if (msg.includes("rate limit") || msg.includes("too many")) {
      return {
        success: false,
        error: t("signupLimitReached"),
      };
    }
    // EMAIL VALIDATION — invalid format, bounced domain, etc.
    if (msg.includes("invalid") && msg.includes("email")) {
      return { success: false, error: t("invalidEmailAddress") };
    }
    // DUPLICATE — try orphan recovery first.
    if (msg.includes("already been registered") || msg.includes("already exists") || msg.includes("already registered")) {
      const recovered = await recoverOrphanUnconfirmedAuthUser(admin, email);
      if (recovered) {
        const retry = await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: false,
          user_metadata: { full_name: fullName, role: "patient" },
        });
        if (retry.error) {
          console.error("[signUpPatient] retry after recovery failed:", retry.error);
          return { success: false, error: t("emailAlreadyRegistered") };
        }
        if (retry.data.user) {
          const { error: insertError } = await insertUserRow({
            id: retry.data.user.id,
            email,
            full_name: fullName,
            role: "patient",
            onboarding_completed: false,
            locale: chosenLocale,
            // Consent received above — acceptedTerms === true (PRD §5.2).
            terms_accepted_at: new Date().toISOString(),
          });
          if (insertError) {
            console.error("[signUpPatient] insert after recovery failed:", insertError);
            return { success: false, error: `DB error: ${insertError.message}` };
          }
          const detailsError = await savePatientRegistrationDetails(
            admin,
            retry.data.user.id,
            details
          );
          if (detailsError) {
            console.error("[signUpPatient] details after recovery failed:", detailsError);
            return { success: false, error: `DB error: ${detailsError}` };
          }
          const sent = await sendVerificationCode(email, chosenLocale ?? ((await getLocale()) as Locale));
          if (!sent.success) console.error("[signUpPatient] verification email send failed");
          // Privacy Policy §12.2 — the new contact goes to the CRM. Queued
          // after the response; never affects the sign-up.
          syncLeadToCrm("patient_signup", { email, fullName, phone: details.phone, city: details.city });
          return { success: true, needsVerification: true, codeSent: sent.success };
        }
        return { success: true, needsVerification: true };
      }
      return { success: false, error: t("emailAlreadyRegisteredVerified") };
    }
    // UNKNOWN — log everything we have, surface the raw message so it's
    // actionable instead of pretending it's a duplicate.
    console.error("[signUpPatient] unhandled auth error:", authError);
    return { success: false, error: authError.message };
  }

  if (authData.user) {
    const { error: insertError } = await insertUserRow({
      id: authData.user.id,
      email,
      full_name: fullName,
      role: "patient",
      onboarding_completed: false,
      locale: chosenLocale,
      // Consent received above — acceptedTerms === true (PRD §5.2).
      terms_accepted_at: new Date().toISOString(),
    });

    if (insertError) {
      console.error("Patient insert error:", insertError);
      return { success: false, error: `DB error: ${insertError.message}` };
    }

    const detailsError = await savePatientRegistrationDetails(
      admin,
      authData.user.id,
      details
    );
    if (detailsError) {
      console.error("[signUpPatient] details insert error:", detailsError);
      return { success: false, error: `DB error: ${detailsError}` };
    }

    // Best-effort: a failed send doesn't fail the signup — the account exists
    // and the code screen can send a fresh one (it is told, via codeSent).
    const sent = await sendVerificationCode(email, chosenLocale ?? ((await getLocale()) as Locale));
    if (!sent.success) console.error("[signUpPatient] verification email send failed");
    // Privacy Policy §12.2 — the new contact goes to the CRM. Queued after the
    // response; never affects the sign-up.
    syncLeadToCrm("patient_signup", { email, fullName, phone: details.phone, city: details.city });
    return { success: true, needsVerification: true, codeSent: sent.success };
  }

  return { success: true, needsVerification: true };
}

export async function signUpPractitioner(
  fullName: string,
  email: string,
  password: string,
  phone: string,
  /** lat/lng are present when the address was picked from Google Places. */
  clinicAddresses: { city: string; street: string; lat?: number; lng?: number }[],
  homeVisits: boolean,
  gender: string,
  consent: RegistrationConsent
): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  const noConsent = await consentProblem(consent);
  if (noConsent) return { success: false, error: noConsent };
  // Shares the auth-signup bucket with patient signups.
  const rl = await checkRateLimit({ bucket: "auth-signup", max: 3, windowSeconds: 300 });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const cities = Array.from(new Set(clinicAddresses.map((a) => a.city).filter(Boolean)));
  // Clinic cities come from the fixed list only (client request, 2026-09) —
  // re-checked here so a typo can't reach the profile and miss every patient
  // searching that city.
  if (cities.some((city) => !isKnownCity(city))) {
    return { success: false, error: (await getTranslations("validation"))("selectCityFromList") };
  }
  // #7 — street is optional, so a city-only clinic still gets stored. Only the
  // city decides whether the row is real.
  const formattedAddresses = clinicAddresses
    .filter((a) => a.city)
    .map((a) => (a.street ? `${a.city} - ${a.street}` : a.city));
  const admin = createAdminClient();
  // Same reasoning as the patient path: the language they registered in is the
  // one every later email — approval, rejection, new booking — is written in.
  const chosenLocale = await signupLocale();

  // CREATE THE AUTH USER WITH THE ADMIN API — exactly like signUpPatient, and
  // deliberately NOT supabase.auth.signUp().
  //
  // Root cause this fixes: auth.signUp() couples account creation to the
  // confirmation-email send. When the project's Auth email-send quota is
  // exhausted, signUp returns 429 `over_email_send_rate_limit` and creates NO
  // user — so practitioner signup failed for EVERY email, including brand-new
  // ones, regardless of DB state or browser session. (Older builds also
  // mis-reported that 429 as "email already registered".) The patient path was
  // immune because admin.createUser never sends mail. signUp's empty-identities
  // "duplicate" signal also only ever matches *confirmed* users, which the
  // orphan-recovery refuses to delete, so that branch could never self-heal.
  //
  // admin.createUser can't be throttled by the email rate limit; the
  // verification mail is sent separately and best-effort below.
  const meta = { full_name: fullName, role: "practitioner", gender };
  let { data: authData, error: authError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: false, // Require email verification
    user_metadata: meta,
  });

  if (authError) {
    const msg = (authError.message ?? "").toLowerCase();
    // RATE LIMIT — Supabase's own throttle. Not a duplicate.
    if (msg.includes("rate limit") || msg.includes("too many")) {
      return {
        success: false,
        error: t("signupLimitReached"),
      };
    }
    // EMAIL VALIDATION — invalid format, bounced domain, etc.
    if (msg.includes("invalid") && msg.includes("email")) {
      return { success: false, error: t("invalidEmailAddress") };
    }
    // DUPLICATE — try orphan recovery first, then retry once.
    if (
      msg.includes("already been registered") ||
      msg.includes("already exists") ||
      msg.includes("already registered")
    ) {
      const recovered = await recoverOrphanUnconfirmedAuthUser(admin, email);
      if (recovered) {
        const retry = await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: false,
          user_metadata: meta,
        });
        authData = retry.data;
        authError = retry.error;
        if (authError) {
          console.error("[signUpPractitioner] retry after recovery failed:", authError);
          return { success: false, error: t("emailAlreadyRegistered") };
        }
      } else {
        // Genuine confirmed duplicate — offer to resume by logging in.
        return {
          success: false,
          canResume: true,
          error: t("emailAlreadyRegisteredVerified"),
        };
      }
    } else {
      // UNKNOWN — surface the raw message instead of pretending it's a dupe.
      console.error("[signUpPractitioner] unhandled auth error:", authError);
      return { success: false, error: authError.message };
    }
  }

  if (authData?.user) {
    // Use admin client for DB inserts (bypasses RLS)
    const { error: userError } = await insertUserRow({
      id: authData.user.id,
      email,
      full_name: fullName,
      role: "practitioner",
      onboarding_completed: false,
      locale: chosenLocale,
      // Consent received above — acceptedTerms === true (PRD §5.2).
      terms_accepted_at: new Date().toISOString(),
    });

    if (userError) {
      console.error("Practitioner user insert error:", userError);
      return { success: false, error: `DB user error: ${userError.message}` };
    }

    // Create practitioner profile with draft status
    const { error: profileError } = await admin
      .from("practitioner_profiles")
      .insert({
        user_id: authData.user.id,
        phone,
        city: cities[0] ?? "",
        clinic_cities: cities,
        clinic_addresses: formattedAddresses,
        home_visits: homeVisits,
        verification_status: "draft",
      });

    if (profileError) {
      console.error("Practitioner profile insert error:", profileError);
      return { success: false, error: `DB profile error: ${profileError.message}` };
    }

    // Discovery's gender filter and PRD §8.1 matching read the profile, not
    // the auth metadata above. A separate write so a database the 2026-10
    // discovery migration hasn't reached yet (no column) can't fail the
    // sign-up; that migration backfills from the metadata anyway.
    if (gender === "male" || gender === "female" || gender === "other") {
      const { error: genderError } = await admin
        .from("practitioner_profiles")
        .update({ gender })
        .eq("user_id", authData.user.id);
      if (genderError) console.error("[signUpPractitioner] gender not saved:", genderError.message);
    }

    // QA 2026-09-28 §4 — keep the Places coordinates so the clinics can be
    // pinned on the discovery map. Best-effort; never fails the sign-up.
    await saveClinicLocations(authData.user.id, clinicAddresses);

    // Best-effort verification email (same pattern as patient). A send failure
    // must NOT fail the signup — the account exists and the user can request a
    // fresh code on the verify screen.
    const sent = await sendVerificationCode(email, chosenLocale ?? ((await getLocale()) as Locale));
    if (!sent.success) console.error("[signUpPractitioner] verification email send failed");

    // Privacy Policy §12.2 — the new therapist goes to the CRM. Queued after
    // the response; never affects the sign-up.
    syncLeadToCrm("therapist_signup", { email, fullName, phone, city: cities[0] ?? null }, { gender });
    return { success: true, needsVerification: true, codeSent: sent.success };
  }

  return { success: true, needsVerification: true };
}

/**
 * Verify the 6-digit code from the verification email. Accepts both the code
 * Heali sends through Resend (lib/auth/auth-email.ts) and, while that is
 * switched off, the one Supabase's mailer sends — whose "Confirm signup"
 * template must then use {{ .Token }} rather than {{ .ConfirmationURL }}.
 */
export async function verifyEmailOtp(email: string, token: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  if (!email || !token) return { success: false, error: t("missingEmailOrCode") };
  // 10 verification attempts per email per 5 min — generous but blocks brute force.
  const rl = await checkRateLimit({
    bucket: "auth-verify",
    max: 10,
    windowSeconds: 300,
    identifier: email.toLowerCase(),
  });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) {
    if (error.message.toLowerCase().includes("expired")) {
      return { success: false, error: t("codeExpired") };
    }
    return { success: false, error: t("codeInvalidOrExpired") };
  }
  // Client notes 2026-10-04 — the "registration complete" mail, once.
  if (data.user) queueWelcomeEmail(data.user.id);
  return { success: true };
}

export async function resendEmailOtp(email: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  if (!email) return { success: false, error: t("missingEmail") };
  // 1 resend per email per 60s — enough breathing room for legit users
  // without enabling abuse of the mail server.
  const rl = await checkRateLimit({
    bucket: "auth-resend",
    max: 1,
    windowSeconds: 60,
    identifier: email.toLowerCase(),
  });
  if (!rl.success) {
    return { success: false, error: t("tryAgainInSeconds", { seconds: rl.retryAfterSeconds }) };
  }
  // Written in the language of the page they asked from.
  const sent = await sendVerificationCode(email, (await getLocale()) as Locale);
  if (sent.alreadyVerified) return { success: false, error: t("emailAlreadyVerified") };
  if (!sent.success) return { success: false, error: t("codeSendFailed"), codeSent: false };
  return { success: true };
}

export async function resetPassword(email: string): Promise<ActionResult> {
  const t = await getTranslations("actionErrors");
  // Cap forgot-password to 3 per IP per 5 min so we don't spam users with
  // reset mails or open an enumeration surface.
  const rl = await checkRateLimit({ bucket: "auth-reset", max: 3, windowSeconds: 300 });
  if (!rl.success) {
    return { success: false, error: t("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  // Same answer whether or not the address has an account, so this form can't
  // be used to find out who is registered.
  await sendPasswordResetEmail(email.trim(), (await getLocale()) as Locale);
  return { success: true };
}

export async function updatePassword(password: string): Promise<ActionResult> {
  const supabase = await createClient();

  const { error } = await supabase.auth.updateUser({ password });

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true };
}

/**
 * Starts "Sign in with Google" and returns Google's address; the button sends
 * the browser there itself (a redirect thrown from here reached the button as
 * a failure).
 *
 * The return address is built from the site the user is actually on, so the
 * one-time code comes back to the same place that stored its verifier cookie
 * — localhost, the Vercel address or a custom domain alike. Each of those has
 * to be on Supabase's Redirect URLs list, or Supabase falls back to its Site
 * URL (which middleware then hands on to the callback).
 */
export async function signInWithGoogle(): Promise<{ url?: string; error?: string }> {
  // No "remember me" on the Google path — the session is a normal persistent one.
  (await cookies()).delete(SESSION_ONLY_COOKIE);
  const supabase = await createClient({ sessionOnly: false });

  // A server action's Origin is checked against the host by Next itself, so
  // it is this site's own address.
  const origin = ((await headers()).get("origin") ?? publicSiteUrl()).replace(/\/$/, "");

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${origin}/auth/callback` },
  });

  if (error || !data.url) {
    console.error("[signInWithGoogle] failed:", error?.message ?? "no URL returned");
    return { error: error?.message ?? "no_url" };
  }
  return { url: data.url };
}

export async function signOut(): Promise<void> {
  // Don't let a transient Supabase error keep the user signed in. We log
  // and still redirect to /login — the worst case is a stale cookie that
  // middleware will clear on the next request.
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch (err) {
    console.error("[signOut] supabase.auth.signOut failed:", err);
  }
  redirect("/login");
}
