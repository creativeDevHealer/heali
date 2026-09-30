/**
 * Session length — client Terms of Use §4 and Therapist Agreement §9.2
 * (16.09.2026).
 *
 * A treatment is 55 minutes unless Heali approved a different length for that
 * treatment type, and whatever the length is, the patient is shown it before
 * booking. Free of server imports on purpose: the treatment-types editor, the
 * booking page, slot generation and the calendar links all read these numbers.
 */

export const DEFAULT_SESSION_MINUTES = 55;

/** Bounds a therapist may enter. Anything but 55 still waits on admin approval. */
export const MIN_SESSION_MINUTES = 15;
export const MAX_SESSION_MINUTES = 240;

/** Whether a therapist-entered length is acceptable to store. */
export function isValidSessionMinutes(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_SESSION_MINUTES &&
    value <= MAX_SESSION_MINUTES
  );
}

/**
 * A stored length, read defensively. Rows written before durations existed (or
 * read before the migration ran) come back without one and mean the default.
 */
export function sessionMinutes(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_SESSION_MINUTES;
}
