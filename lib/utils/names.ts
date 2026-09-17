/**
 * #25 — a therapist is titled by first name only on their profile and card.
 *
 * Lives in a plain module rather than next to the card component: the card is
 * a client component, and a server page calling a function exported from a
 * client module throws at render ("Attempted to call firstNameOf() from the
 * server"), which took every therapist profile down.
 *
 * Splitting on whitespace keeps compound first names like "בת שבע" intact only
 * when they're hyphenated, which matches how the display names are entered.
 */
export function firstNameOf(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? fullName;
}
