import type { Locale } from "@/i18n/request";

/**
 * Reading treatment-type and speciality names in the viewer's language.
 *
 * These names are DATA, not UI copy — they live in the database and admin or
 * therapists create new ones, so next-intl cannot hold them: a row added next
 * week would have no message key. Each row instead carries an optional
 * `name_en` beside its Hebrew `name`.
 *
 * Everything falls back to the Hebrew name, so a row nobody has translated yet
 * renders exactly as it does today rather than blank.
 */

/** Select list for any query whose result is shown to a user. */
export const TAXONOMY_NAME_COLUMNS = "id, name, name_en";

export interface LocalisableName {
  name: string;
  name_en?: string | null;
}

/** The name to display. Hebrew unless an English one exists and English is asked for. */
export function localisedName(row: LocalisableName | null | undefined, locale: Locale): string {
  if (!row) return "";
  if (locale === "en" && row.name_en) return row.name_en;
  return row.name;
}

/** id → display name, for the common "resolve a list of ids" shape. */
export function localisedNameMap(
  rows: readonly (LocalisableName & { id: string })[] | null | undefined,
  locale: Locale
): Map<string, string> {
  return new Map((rows ?? []).map((row) => [row.id, localisedName(row, locale)]));
}

/**
 * Package name and description in the viewer's language.
 *
 * Same rule as the taxonomy: a package is an admin-managed row, and its English
 * fields are optional so an untranslated package still reads correctly.
 */
export interface LocalisablePackage {
  name: string;
  name_en?: string | null;
  description?: string | null;
  description_en?: string | null;
}

export function localisedPackage(
  row: LocalisablePackage,
  locale: Locale
): { name: string; description: string } {
  const english = locale === "en";
  return {
    name: english && row.name_en ? row.name_en : row.name,
    description:
      (english && row.description_en ? row.description_en : row.description) ?? "",
  };
}

/**
 * The English name for a package name captured at purchase time.
 *
 * A bought package, a gift and a B2B send each store the package's name on the
 * row rather than pointing at the catalogue, so a later rename cannot change
 * what someone already holds. That snapshot is deliberate and this does not
 * undo it: the catalogue's English name is used only when the catalogue's
 * Hebrew name still matches the snapshot — i.e. the package has not been
 * renamed since. Once they diverge the snapshot wins in both languages, which
 * is the whole point of taking one.
 */
export function localisedSnapshotName(
  snapshot: string | null | undefined,
  catalogue: LocalisablePackage | null | undefined,
  locale: Locale
): string {
  const stored = snapshot ?? "";
  if (locale !== "en" || !catalogue?.name_en) return stored;
  return catalogue.name === stored ? catalogue.name_en : stored;
}
