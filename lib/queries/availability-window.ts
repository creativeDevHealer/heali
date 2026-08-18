/**
 * How soon a practitioner's calendar opens up — patient notes #19.
 *
 * Lives in its own module (no `server-only`, no runtime code) because both the
 * server query helper and client components like the practitioner card need it.
 * It can't be re-exported from a `"use server"` file: those may only export
 * async functions, so a type re-export fails at build time.
 *
 * `null` means nothing free inside the horizon. Per #17.1 that must not hide the
 * practitioner — it only means no badge, since they can still be messaged.
 */
export type AvailabilityWindow = "today" | "tomorrow" | "this_week" | "next_week";
