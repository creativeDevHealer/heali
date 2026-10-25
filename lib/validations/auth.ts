import { z } from "zod";
import { isKnownCity } from "@/lib/constants/israel-cities";

/**
 * Auth form schemas — patient note P3 / therapist note T1.
 *
 * These are FACTORIES rather than plain constants because a Zod schema is built
 * at module scope, where no translator exists, and its messages are rendered
 * straight into the form. Passing the translator in is what lets one schema
 * produce Hebrew or English error text without the consumer having to resolve
 * every field's message by hand.
 *
 * Consumers build the schema once with `useMemo` and hand it to `zodResolver`,
 * so `errors.field.message` arrives already translated.
 */
export type Translator = (key: string) => string;

export function makeLoginSchema(t: Translator) {
  return z.object({
    email: z.string().email(t("invalidEmail")),
    password: z.string().min(8, t("passwordMin")),
    // Client request, 2026-09 — "remember me", and explicit consent to the
    // Terms of Use and Privacy Policy (must be ticked, so `false` fails).
    rememberMe: z.boolean(),
    acceptTerms: z.literal(true, { message: t("acceptTermsRequired") }),
  });
}
export type LoginValues = z.infer<ReturnType<typeof makeLoginSchema>>;

// Patient notes #12 / #43 — the registration form now collects everything the
// deleted /onboarding "personal details" step used to ask for, so a patient is
// fully set up the moment they verify their email.
//
// "Confirm password" is deliberately gone (#12): the eye toggle on the password
// field replaces it as the typo guard.
export function makePatientRegisterSchema(t: Translator) {
  return z.object({
    fullName: z.string().trim().min(2, t("required")).max(80, t("nameTooLong")),
    email: z.string().email(t("invalidEmail")),
    password: z.string().min(8, t("passwordMin")).max(72, t("passwordMax")),
    // Legal gate — must be actively checked, so `false` has to fail.
    isOver18: z.literal(true, { message: t("confirmOver18") }),
    dateOfBirth: z
      .string()
      .min(1, t("required"))
      .refine((value) => {
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) return false;
        return parsed <= new Date();
      }, t("invalidDateOfBirth")),
    gender: z.enum(["male", "female", "other"], { message: t("selectGender") }),
    // Picked from the fixed list, never free text — it is what matches a
    // patient to nearby therapists.
    city: z.string().min(1, t("required")).refine(isKnownCity, t("selectCityFromList")),
    phone: z.string().min(9, t("invalidPhone")),
    acceptTerms: z.literal(true, { message: t("acceptTermsRequired") }),
  });
}
export type PatientRegisterValues = z.infer<ReturnType<typeof makePatientRegisterSchema>>;

// A Google sign-up skips the registration form, so it answers the same
// questions — consent, 18+, date of birth, gender, city, phone — on
// /complete-profile (PRD §5.2, §6.1). Picked from the registration schema so
// the two can never validate differently; the server runs it again.
export function makePatientCompletionSchema(t: Translator) {
  return makePatientRegisterSchema(t).pick({
    isOver18: true,
    dateOfBirth: true,
    gender: true,
    city: true,
    phone: true,
    acceptTerms: true,
  });
}
export type PatientCompletionValues = z.infer<ReturnType<typeof makePatientCompletionSchema>>;

// #7 — city is required, street is optional. A therapist who works out of a
// building with no street address (or who picked a city-level Places result)
// can still register; the street is stored as "" and simply not displayed.
export function makeClinicAddressSchema(t: Translator) {
  return z.object({
    city: z.string().min(1, t("selectCity")).refine(isKnownCity, t("selectCityFromList")),
    street: z.string(),
    // QA 2026-09-28 §4 — coordinates from Google Places, when the address was
    // picked there; they pin the clinic on the discovery map.
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  });
}
export type ClinicAddress = z.infer<ReturnType<typeof makeClinicAddressSchema>>;

export function makePractitionerRegisterSchema(t: Translator) {
  return z
    .object({
      fullName: z.string().trim().min(2, t("required")).max(80, t("nameTooLong")),
      email: z.string().email(t("invalidEmail")),
      password: z.string().min(8, t("passwordMin")).max(72, t("passwordMax")),
      confirmPassword: z.string(),
      phone: z.string().min(9, t("invalidPhone")),
      // #6 — therapists are Male / Female only.
      gender: z.enum(["male", "female"], { message: t("selectGender") }),
      clinicAddresses: z.array(makeClinicAddressSchema(t)),
      homeVisits: z.boolean(),
      acceptTerms: z.literal(true, { message: t("acceptTermsRequired") }),
    })
    .refine((data) => data.password === data.confirmPassword, {
      message: t("passwordsDoNotMatch"),
      path: ["confirmPassword"],
    })
    .refine((data) => data.clinicAddresses.length > 0 || data.homeVisits, {
      message: t("clinicOrHomeVisits"),
      path: ["clinicAddresses"],
    });
}
export type PractitionerRegisterValues = z.infer<
  ReturnType<typeof makePractitionerRegisterSchema>
>;

/**
 * A signed-in patient joining as a therapist with the same account (client
 * notes 2026-10-25): name, email, password and consent come from the account
 * they already have, so only the therapist-specific fields are asked.
 */
export function makePractitionerUpgradeSchema(t: Translator) {
  return z
    .object({
      phone: z.string().trim().min(9, t("invalidPhone")),
      // #6 — therapists are Male / Female only.
      gender: z.enum(["male", "female"], { message: t("selectGender") }),
      clinicAddresses: z.array(makeClinicAddressSchema(t)),
      homeVisits: z.boolean(),
    })
    .refine((data) => data.clinicAddresses.length > 0 || data.homeVisits, {
      message: t("clinicOrHomeVisits"),
      path: ["clinicAddresses"],
    });
}
export type PractitionerUpgradeValues = z.infer<ReturnType<typeof makePractitionerUpgradeSchema>>;

export function makeForgotPasswordSchema(t: Translator) {
  return z.object({
    email: z.string().email(t("invalidEmail")),
  });
}
export type ForgotPasswordValues = z.infer<ReturnType<typeof makeForgotPasswordSchema>>;

export function makeResetPasswordSchema(t: Translator) {
  return z
    .object({
      password: z.string().min(8, t("passwordMin")).max(72, t("passwordMax")),
      confirmPassword: z.string(),
    })
    .refine((data) => data.password === data.confirmPassword, {
      message: t("passwordsDoNotMatch"),
      path: ["confirmPassword"],
    });
}
export type ResetPasswordValues = z.infer<ReturnType<typeof makeResetPasswordSchema>>;
