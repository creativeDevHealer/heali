import { serve } from "inngest/next";
import { inngest } from "@/lib/inngest/client";
import { dispatchAdminNewsletter } from "@/lib/inngest/admin-newsletters";
import {
  sendSurveyAfterScan,
  practitionerApprovalReminder,
  bookingApprovalReminders,
  expireStaleBookingRequests,
} from "@/lib/inngest/functions";
import {
  chargeMonthlyRetainers,
  dispatchScheduledGifts,
  dispatchScheduledPackageGifts,
} from "@/lib/inngest/b2b";
import {
  orgOnboardingNudge,
  dormantOrgReminder,
  employeeEventReminders,
  retainerEndingReminder,
  retainerChargeFailureAlerts,
  employeeCreditReminders,
} from "@/lib/inngest/b2b-emails";
import { expireBusinessCredits } from "@/lib/inngest/credit-expiry";
import { normalisePractitionerPhoto } from "@/lib/inngest/photos";
import { syncGoogleCalendars, syncOneGoogleCalendar } from "@/lib/inngest/calendar";
import {
  invoiceWindowOpened,
  invoiceReminder,
  invoiceFinalReminder,
} from "@/lib/inngest/income";
import {
  registrationFollowUpEmail,
  firstTreatmentFollowUpEmail,
  packageMidpointFollowUpEmail,
  packageFinishedFollowUpEmail,
} from "@/lib/inngest/lifecycle-emails";

// Inngest receives function invocations on this endpoint and dispatches
// to the registered handlers. Inert until INNGEST_EVENT_KEY +
// INNGEST_SIGNING_KEY are set in Vercel — the route still mounts so
// Inngest can fingerprint the registered functions when wiring up.
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    sendSurveyAfterScan,
    practitionerApprovalReminder,
    bookingApprovalReminders,
    expireStaleBookingRequests,
    chargeMonthlyRetainers,
    dispatchScheduledGifts,
    orgOnboardingNudge,
    dormantOrgReminder,
    employeeEventReminders,
    retainerEndingReminder,
    retainerChargeFailureAlerts,
    employeeCreditReminders,
    invoiceWindowOpened,
    invoiceReminder,
    invoiceFinalReminder,
    dispatchScheduledPackageGifts,
    normalisePractitionerPhoto,
    syncGoogleCalendars,
    syncOneGoogleCalendar,
    // Client notes 2026-10-04 (part 3) — the lifecycle emails.
    registrationFollowUpEmail,
    firstTreatmentFollowUpEmail,
    packageMidpointFollowUpEmail,
    packageFinishedFollowUpEmail,
    dispatchAdminNewsletter,
    // Client notes 2026-10-20 — business benefits expire after two years.
    expireBusinessCredits,
  ],
});
