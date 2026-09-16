import type { LegalDocument } from "@/lib/legal/types";

/**
 * Renders one of the client's legal documents (see lib/legal/types.ts).
 *
 * The text is Hebrew whichever language the reader picked, so the document
 * itself is always laid out right-to-left — an English reader sees an English
 * site around a Hebrew document, not a Hebrew document forced into LTR.
 */
export function LegalDocumentView({
  doc,
  notice,
  compact = false,
}: {
  doc: LegalDocument;
  /** Shown above the text, e.g. "this document is in Hebrew". */
  notice?: string;
  /** Inside the therapist onboarding box, where space is tighter. */
  compact?: boolean;
}) {
  return (
    <article dir="rtl" className="text-right">
      <h1 className={compact ? "text-[20px] font-semibold text-foreground" : "text-[28px] font-bold text-black md:text-[34px]"}>
        {doc.title}
      </h1>
      <p className="mt-1 text-[15px] text-muted-foreground">{doc.subtitle}</p>
      <p className="mt-1 text-[13px] text-muted-foreground">{doc.meta}</p>

      {notice && (
        <p className="mt-4 rounded-[10px] bg-[#f4f7f7] p-3 text-[13px] text-muted-foreground" dir="ltr">
          {notice}
        </p>
      )}

      {doc.intro && <p className="mt-5 text-[15px] leading-7 text-foreground">{doc.intro}</p>}

      {doc.summary.length > 0 && (
        <div className="mt-6 overflow-x-auto rounded-[12px] border border-border">
          <table className="w-full text-[14px]">
            <tbody>
              {doc.summary.map((row) => (
                <tr key={row.label} className="border-b border-border/60 last:border-0">
                  <th scope="row" className="w-[34%] bg-[#f9fbfb] p-3 text-start font-medium text-foreground">
                    {row.label}
                  </th>
                  <td className="p-3 text-muted-foreground">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-6 flex flex-col gap-3">
        {doc.blocks.map((block, i) =>
          block.type === "heading" ? (
            <h2
              key={i}
              className={
                compact
                  ? "mt-3 text-[16px] font-semibold text-foreground"
                  : "mt-4 text-[19px] font-semibold text-black"
              }
            >
              {block.text}
            </h2>
          ) : (
            <p
              key={i}
              className={`text-[15px] leading-7 ${block.type === "clause" ? "text-muted-foreground" : "text-foreground"}`}
            >
              {block.text}
            </p>
          )
        )}
      </div>
    </article>
  );
}
