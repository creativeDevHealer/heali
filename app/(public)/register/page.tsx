import { redirect } from "next/navigation";

/**
 * Patient notes #11 — the "are you a patient or a therapist?" welcome screen is
 * removed. Therapists now enter through the dedicated /for-therapists gate
 * linked from the nav (#69), so this fork no longer earns its step.
 *
 * Kept as a redirect rather than deleted outright because /register is linked
 * from the login tab switcher, the public header, and existing emails. The
 * redirect that actually runs is in next.config.ts; this is the fallback.
 */
export default function RegisterPage() {
  redirect("/register/patient");
}
