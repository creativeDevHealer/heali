/**
 * Which automatic emails admin can edit — shared by the senders
 * (lib/email/managed-lifecycle.ts, server-only) and the admin screen
 * (app/(admin)/admin/email), so this file holds no server code.
 */

export const MANAGED_LIFECYCLE_KINDS = [
  "lifecycle_welcome_followup",
  "lifecycle_first_treatment",
  "lifecycle_package_midpoint",
  "lifecycle_package_finished",
] as const;

/**
 * The account emails admin can now edit too — client notes 2026-10-25: "give
 * admin the ability to edit the automatic emails from within the system
 * (registration email, login email, etc.)". Same model as the lifecycle four:
 * a subject and an opening paragraph per language, blank = the shipped wording.
 * Links, codes, QR codes and the rest of each email stay as they are — only
 * the words around them are editable, so an edit can't break a sign-in.
 */
export const MANAGED_AUTOMATIC_KINDS = [
  "account_welcome_patient",
  "account_welcome_practitioner",
  "auth_verification_code",
  "auth_password_reset",
  "therapist_invite",
  "practitioner_approved",
] as const;

export const MANAGED_EMAIL_KINDS = [...MANAGED_AUTOMATIC_KINDS, ...MANAGED_LIFECYCLE_KINDS] as const;
export type ManagedEmailKind = (typeof MANAGED_EMAIL_KINDS)[number];

/**
 * Which kinds take the admin's paragraph in place of their own opening line
 * (the templates in lib/email/auth-templates.ts and account-templates.ts accept
 * it as `copy`). The rest — the lifecycle four, and the approval email whose
 * structure is maintained separately — get it added above the email instead.
 */
export const REPLACES_INTRO_KINDS: ReadonlySet<string> = new Set<ManagedEmailKind>([
  "account_welcome_patient",
  "account_welcome_practitioner",
  "auth_verification_code",
  "auth_password_reset",
  "therapist_invite",
]);
