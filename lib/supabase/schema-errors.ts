/**
 * PostgREST's answers when a query names something the database doesn't have
 * yet — a migration that ships with the code but runs after the deploy. Code
 * that depends on such a migration checks for these and falls back to the old
 * behaviour instead of failing.
 */

type PostgrestLikeError = { code?: string; message?: string } | null | undefined;

/** A write or read naming a column that doesn't exist. */
export function isMissingColumnError(error: PostgrestLikeError): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST204" ||
    error.code === "42703" ||
    /column .* does not exist|Could not find the .* column/i.test(error.message ?? "")
  );
}

/** A query against a table that doesn't exist. */
export function isMissingTableError(error: PostgrestLikeError): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    /relation .* does not exist|Could not find the table/i.test(error.message ?? "")
  );
}
