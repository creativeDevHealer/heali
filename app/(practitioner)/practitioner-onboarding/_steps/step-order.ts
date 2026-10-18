/**
 * Therapist notes — "Onboarding — New Step Order". The wizard's dots, its
 * resume logic and the review screen's Edit buttons all read these numbers, so
 * a future reorder is one edit rather than three that drift apart (the review
 * screen once kept pointing at the retired ten-step order).
 */
export const ONBOARDING_STEP = {
  /** Photo, bio and certification description. */
  about: 1,
  /** Treatment-type blocks: type, specialties, price, length, certificate, invoices. */
  treatments: 2,
  languages: 3,
  bank: 4,
  agreement: 5,
  review: 6,
} as const;

export const TOTAL_ONBOARDING_STEPS = ONBOARDING_STEP.review;

/** #20 — five consecutive invoices per treatment type. */
export const REQUIRED_INVOICES = 5;
