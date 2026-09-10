/**
 * The homepage texts an admin can edit — admin requirements 2026-09 ("edit
 * text inside the site — main banner, etc. — from the admin panel").
 *
 * Client-safe, so the admin form can import it. Each key is also the
 * `landing.<key>` message that supplies the text when nothing is overridden.
 */
export const SITE_COPY_SLOTS = [
  { key: "heroLine1", group: "hero" },
  { key: "heroLine2", group: "hero" },
  { key: "heroLine3", group: "hero" },
  { key: "heroSubtitle", group: "hero" },
  { key: "heroPrompt", group: "hero" },
  { key: "domainsTitle", group: "sections" },
  { key: "domainsSubtitle", group: "sections" },
  { key: "practitionersTitle", group: "sections" },
  { key: "practitionersSubtitle", group: "sections" },
  { key: "packagesTitle", group: "sections" },
  { key: "packagesSubtitle", group: "sections" },
] as const;

export type SiteCopyKey = (typeof SITE_COPY_SLOTS)[number]["key"];

/** One stored override: Hebrew, with an optional English twin. */
export interface SiteCopySetting {
  key: SiteCopyKey;
  value: string;
  valueEn?: string | null;
}

/** The overrides that apply to one language — absent keys use the default. */
export type SiteCopy = Partial<Record<SiteCopyKey, string>>;
