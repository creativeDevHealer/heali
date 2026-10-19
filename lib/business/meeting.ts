/**
 * The "book an intro meeting" form on the business landing page (client notes
 * 2026-10-19). Shared by the dialog and the server action, so it has no
 * imports and is safe in the browser bundle.
 */

/** Headcount ranges offered in the form. Numbers only, so they need no translation. */
export const MEETING_TEAM_SIZES = ["1-50", "51-200", "201-1000", "1000+"] as const;
export type MeetingTeamSize = (typeof MEETING_TEAM_SIZES)[number];

export const MEETING_LIMITS = {
  fullName: 120,
  companyName: 160,
  email: 320,
  phone: 30,
  message: 1000,
} as const;

export interface MeetingRequestInput {
  fullName: string;
  companyName: string;
  email: string;
  phone: string;
  teamSize: MeetingTeamSize;
  message?: string;
}

/** Which field failed, keyed to the dialog's error messages. */
export type MeetingFieldError = "required" | "invalidEmail" | "invalidPhone";

export type MeetingRequestResult =
  | { success: true }
  | {
      success: false;
      /** A ready-to-show message (rate limit, a server failure). */
      error?: string;
      fieldErrors?: Partial<Record<keyof MeetingRequestInput, MeetingFieldError>>;
    };
