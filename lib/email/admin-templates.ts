/**
 * A free-form message the Heali team writes in the admin panel — used to email
 * organizations directly from the system (admin requirements, 2026-09).
 *
 * The admin types plain text. It is HTML-escaped and split into paragraphs
 * here, so nothing typed can inject markup into the email. The direction
 * follows the text itself: an admin writing in Hebrew gets RTL, in English LTR.
 */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function adminMessageEmail(params: { subject: string; body: string }) {
  const rtl = /[֐-׿]/.test(params.body + params.subject);
  const paragraphs = params.body
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;">${escapeHtml(p).replace(/\n/g, "<br />")}</p>`)
    .join("");

  return {
    subject: params.subject.trim(),
    html: `
      <div dir="${rtl ? "rtl" : "ltr"}" style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#1a1a1a;line-height:1.6;">
        <p style="font-size:22px;font-weight:bold;color:#21544E;margin:0 0 24px;">Heali</p>
        ${paragraphs}
        <p style="color:#9f9f9f;margin-top:32px;">${rtl ? "צוות Heali" : "The Heali team"}</p>
      </div>
    `,
    text: `${params.body.trim()}\n\n${rtl ? "צוות Heali" : "The Heali team"}`,
  };
}
