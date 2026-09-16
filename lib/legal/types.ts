/**
 * The legal documents the client supplies as Word files (terms of use,
 * privacy policy, accessibility statement, therapist agreement).
 *
 * The wording is legal text, so it is never retyped: `docs/legal/*.txt` holds
 * it verbatim and `scripts/build-legal-content.mjs` turns those into
 * `lib/legal/documents.ts`. To publish an update, drop in the new text and
 * run the script again.
 */

export type LegalSlug = "terms" | "privacy" | "accessibility" | "therapistAgreement";

export interface LegalSummaryRow {
  label: string;
  value: string;
}

export interface LegalBlock {
  /** A numbered section title, a numbered clause, or plain prose. */
  type: "heading" | "clause" | "paragraph";
  text: string;
}

export interface LegalDocument {
  title: string;
  /** "אתר ופלטפורמת Heali" — the line under the title. */
  subtitle: string;
  /** Company, registration number and the date the document was updated. */
  meta: string;
  intro: string;
  /** The "at a glance" table at the top of the document, if it has one. */
  summary: LegalSummaryRow[];
  blocks: LegalBlock[];
}
