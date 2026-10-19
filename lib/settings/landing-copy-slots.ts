/**
 * The editable landing-copy slots — #99.
 *
 * Deliberately its own module with no imports: the admin form is a client
 * component and needs this list to render its rows, while `lib/settings/b2b.ts`
 * is server-only (it reaches for the service-role Supabase client). Importing
 * the constant from there would drag the whole server module into the browser
 * bundle and fail the build.
 *
 * Each slot names the message key it falls back to when admin has not
 * overridden it. Adding an entry here is what exposes a new field in the form.
 */
export const LANDING_COPY_SLOTS = [
  { key: "heroEyebrow", fallback: "hero.eyebrow" },
  { key: "heroTitle", fallback: "hero.title" },
  { key: "heroLead", fallback: "hero.lead" },
  { key: "heroBody", fallback: "hero.body" },
  { key: "ctaRegister", fallback: "hero.ctaRegister" },
  { key: "ctaMeeting", fallback: "hero.ctaMeeting" },
  { key: "platformEyebrow", fallback: "platform.eyebrow" },
  { key: "platformTitle", fallback: "platform.title" },
  { key: "platformBody", fallback: "platform.body" },
  { key: "modelsTitle", fallback: "models.title" },
  { key: "modelsSubtitle", fallback: "models.subtitle" },
  { key: "builtTitle", fallback: "built.title" },
  { key: "packagesTitle", fallback: "packages.title" },
  { key: "packagesSubtitle", fallback: "packages.subtitle" },
  { key: "sendWithThis", fallback: "packages.sendWithThis" },
  { key: "finalCtaTitle", fallback: "finalCta.title" },
  { key: "finalCtaBody", fallback: "finalCta.body" },
  { key: "finalCtaButton", fallback: "finalCta.cta" },
] as const;

/** An admin override for one slot. Blank in both languages = no override. */
export interface LandingCopySetting {
  /** One of LANDING_COPY_SLOTS. */
  key: string;
  value: string;
  valueEn?: string | null;
}
