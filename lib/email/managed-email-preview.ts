import "server-only";

import { publicSiteUrl } from "@/lib/site-url";
import type { Locale } from "@/lib/email/locale";
import {
  REPLACES_INTRO_KINDS,
  withManagedCopy,
  type ManagedCopy,
  type ManagedEmailKind,
} from "@/lib/email/managed-lifecycle";
import { passwordResetEmail, therapistWelcomeEmail, verificationCodeEmail } from "@/lib/email/auth-templates";
import { accountWelcomeEmail } from "@/lib/email/account-templates";
import { practitionerApprovedEmail } from "@/lib/email/templates";
import {
  firstTreatmentEmail,
  packageFinishedEmail,
  packageMidpointEmail,
  welcomeFollowUpEmail,
} from "@/lib/email/lifecycle-marketing-templates";

/**
 * The admin preview of an editable automatic email — client notes 2026-10-25.
 * Renders the real template with sample details and the admin's unsaved copy,
 * so what the screen shows is what the recipient would get. The sample values
 * are placeholders, never anyone's data, and nothing is sent.
 */

// A drawn square instead of a hosted QR: the preview has no therapist to make one for.
const SAMPLE_QR = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="#f4f7f7"/><rect x="20" y="20" width="60" height="60" fill="#21544e"/><rect x="160" y="20" width="60" height="60" fill="#21544e"/><rect x="20" y="160" width="60" height="60" fill="#21544e"/><rect x="110" y="110" width="30" height="30" fill="#21544e"/></svg>'
)}`;

export function renderManagedEmailPreview(
  kind: ManagedEmailKind,
  locale: Locale,
  copy: ManagedCopy
): { subject: string; html: string } {
  const he = locale !== "en";
  const site = publicSiteUrl();
  const name = he ? "דנה" : "Dana";
  const packageName = he ? "חבילת 5 טיפולים" : "5-session package";
  const replaced = REPLACES_INTRO_KINDS.has(kind) ? copy : null;

  const base = (() => {
    switch (kind) {
      case "account_welcome_patient":
      case "account_welcome_practitioner":
        return accountWelcomeEmail({
          name,
          kind: kind === "account_welcome_practitioner" ? "practitioner" : "patient",
          link: kind === "account_welcome_practitioner" ? `${site}/practitioner-onboarding` : `${site}/discovery`,
          locale,
          copy: replaced,
        });
      case "auth_verification_code":
        return verificationCodeEmail({ code: "123456", locale, copy: replaced });
      case "auth_password_reset":
        return passwordResetEmail({ link: `${site}/auth/reset-password`, locale, copy: replaced });
      case "therapist_invite":
        return therapistWelcomeEmail({
          name, email: "dana@example.com", link: `${site}/auth/reset-password`,
          renewUrl: `${site}/forgot-password`, locale, copy: replaced,
        });
      case "practitioner_approved":
        return practitionerApprovedEmail({
          practitionerName: name, qrImageUrl: SAMPLE_QR, scanUrl: `${site}/scan/sample`,
          changedFieldLabels: [], isPublished: true, gender: null, siteUrl: site,
          profileUrl: `${site}/practitioners`, agreementUrl: `${site}/practitioner-agreement`, locale,
        });
      case "lifecycle_welcome_followup":
        return welcomeFollowUpEmail({
          name, heldPackage: null, discoveryLink: `${site}/discovery`,
          packagesLink: `${site}/packages`, unsubscribeLink: null, locale,
        });
      case "lifecycle_first_treatment":
        return firstTreatmentEmail({
          name, therapistName: he ? "יעל לוי" : "Yael Levi", bookAgainLink: `${site}/discovery`,
          reviewLink: null, unsubscribeLink: null, locale,
        });
      case "lifecycle_package_midpoint":
        return packageMidpointEmail({
          name, packageName, usedSessions: 3, totalSessions: 5, remainingSessions: 2,
          redeemLink: `${site}/discovery`, unsubscribeLink: null, locale,
        });
      case "lifecycle_package_finished":
        return packageFinishedEmail({
          name, packageName, totalSessions: 5, buyAgainLink: `${site}/packages`,
          similar: [], packagesLink: null, unsubscribeLink: null, locale,
        });
    }
  })();

  // Kinds whose template took the copy above are done; the rest get it the
  // way the sender applies it — a paragraph above the email.
  const result = replaced ? base : withManagedCopy(copy, locale, base);
  return { subject: result.subject, html: result.html };
}
