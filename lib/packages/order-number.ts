/**
 * The order number on a package purchase or gift — client notes 2026-10-04:
 * "we bought packages and got no order confirmation with a number".
 *
 * `order_number` is a short sequential number shared by purchases and gifts
 * (db/migrations/2026-10-fixes-account.sql), shown as "HL-100245". Until that
 * migration has run the row has no such column, and the number is derived from
 * the row's id instead ("HL-3F9A1C2B") — still unique enough to quote, and it
 * never changes for the same record.
 *
 * Client-safe on purpose: the wallet and the confirmation email format it the
 * same way.
 */

export const ORDER_NUMBER_PREFIX = "HL-";

export function packageOrderNumber(row: { id: string; order_number?: unknown }): string {
  const sequential = Number(row.order_number);
  if (row.order_number != null && Number.isSafeInteger(sequential) && sequential > 0) {
    return `${ORDER_NUMBER_PREFIX}${sequential}`;
  }
  return `${ORDER_NUMBER_PREFIX}${row.id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}
