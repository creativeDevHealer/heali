/**
 * Booking a treatment for a minor — client Terms of Use §4 and Privacy Policy
 * §22 (16.09.2026).
 *
 * Accounts stay 18+: the account holder is the parent or legal guardian and
 * books on the child's behalf, giving consent as part of the booking. Under 16
 * the child must arrive with an adult; at 16–17 they may come alone on the
 * strength of that consent.
 *
 * Client-safe on purpose — the booking form, createBooking and the therapist's
 * views all apply the same rules.
 */

/** Oldest age that still counts as a minor. */
export const MINOR_MAX_AGE = 17;

/** From this age a minor may arrive without an adult. */
export const UNACCOMPANIED_MIN_AGE = 16;

const MAX_NAME_LENGTH = 120;

/** What the patient submits when the treatment is for a minor. */
export interface MinorBookingInput {
  name: string;
  age: number;
  guardianName: string;
  /** The parent/guardian ticked the consent box. */
  guardianConsent: boolean;
}

/** A minor's details as stored on a booking and shown to the therapist. */
export interface BookingMinor {
  name: string;
  age: number;
  guardianName: string;
}

/** Which field is missing or wrong — also the bookingOptions error key suffix. */
export type MinorInputProblem = "minorName" | "minorAge" | "guardianName" | "guardianConsent";

export function mustArriveAccompanied(age: number): boolean {
  return age < UNACCOMPANIED_MIN_AGE;
}

export function isValidMinorAge(age: unknown): age is number {
  return typeof age === "number" && Number.isInteger(age) && age >= 0 && age <= MINOR_MAX_AGE;
}

/** The first thing wrong with the submitted details, or null when they're complete. */
export function minorInputProblem(input: MinorBookingInput): MinorInputProblem | null {
  const name = input.name?.trim() ?? "";
  if (!name || name.length > MAX_NAME_LENGTH) return "minorName";
  if (!isValidMinorAge(input.age)) return "minorAge";
  const guardian = input.guardianName?.trim() ?? "";
  if (!guardian || guardian.length > MAX_NAME_LENGTH) return "guardianName";
  if (input.guardianConsent !== true) return "guardianConsent";
  return null;
}
