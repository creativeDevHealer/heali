import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { localeForUser } from "@/lib/email/locale";
import { practitionerScanUrl, QR_STYLE } from "@/lib/qr/practitioner-qr";
import { directionFor } from "@/i18n/request";
import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { publicSiteUrl } from "@/lib/site-url";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char] ?? char);
}

export async function GET() {
  // Failures surface as a toast inside the session that asked for the download,
  // so they follow the request cookie like every other route handler. Resolved
  // before the try so the catch below can reach it too.
  const t = await getTranslations("actionErrors");

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: t("notSignedIn") }, { status: 401 });
    }

    // Get practitioner profile to find their QR token
    const { data: profile } = await supabase
      .from("practitioner_profiles")
      .select("id, qr_code_url, user_id, display_name")
      .eq("user_id", user.id)
      .single();

    if (!profile) {
      return NextResponse.json({ error: t("practitionerProfileNotFound") }, { status: 404 });
    }

    // The card must carry the therapist's secret QR token — the value the scan
    // page looks up — never the profile id. The id is public (it is in every
    // profile URL), so a card built from it would both fail to scan and, if the
    // scan accepted it, let anyone confirm attendance without being there.
    // Approval sets the token; one is created here only if it is somehow
    // missing, and approval keeps an existing token, so the card stays valid.
    let qrToken = (profile.qr_code_url as string | null) ?? null;
    if (!qrToken) {
      qrToken = crypto.randomUUID();
      const { error } = await createAdminClient()
        .from("practitioner_profiles")
        .update({ qr_code_url: qrToken })
        .eq("id", profile.id)
        .is("qr_code_url", null);
      if (error) throw error;
    }

    // The card is printed once and hung in the therapist's own treatment room,
    // where it outlives the session that generated it. So it follows the
    // therapist's stored account language rather than the cookie of whichever
    // session happened to hit "download" — the same reason email resolves the
    // recipient's stored locale instead of a request cookie.
    const locale = await localeForUser(user.id);
    const tCard = await getTranslations({ locale, namespace: "qrCard" });

    // Build the scan URL — this is what patients scan
    const scanUrl = practitionerScanUrl(qrToken);

    // Generate QR code as SVG string
    const qrSvg = await QRCode.toString(scanUrl, {
      type: "svg",
      width: 300,
      ...QR_STYLE,
    });

    // Build a simple printable HTML page that looks like a PDF
    const html = `<!DOCTYPE html>
<html dir="${directionFor(locale)}" lang="${locale}">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(tCard("documentTitle"))}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: Arial, sans-serif; min-height: 100vh; background: #f4f7f7; display: grid; place-items: center; padding: 24px; color: #183c38; }
    .card { width: min(100%, 420px); background: #fff; text-align: center; padding: 40px 30px 34px; border: 1px solid #cddbd9; border-top: 8px solid #21544e; border-radius: 8px; }
    .logo { display: block; width: 168px; height: auto; margin: 0 auto 12px; }
    .subtitle { font-size: 15px; line-height: 1.5; margin-bottom: 15px; }
    .name { font-size: 20px; font-weight: 700; margin-bottom: 18px; overflow-wrap: anywhere; }
    .qr { margin: 0 auto 18px; }
    .qr svg { width: min(100%, 280px); height: auto; }
    .instructions { font-size: 16px; font-weight: 700; margin-bottom: 8px; }
    .sub-instructions { font-size: 13px; line-height: 1.5; color: #546b68; }
    @page { size: A4; margin: 14mm; }
    @media print { body { min-height: auto; padding: 0; background: #fff; } .card { width: 100%; border: none; border-top: 8px solid #21544e; padding: 36mm 20mm; } }
  </style>
</head>
<body>
  <div class="card">
    <img class="logo" src="${publicSiteUrl()}/images/brand/heali-logo.png" alt="Heali">
    <div class="subtitle">${escapeHtml(tCard("tagline"))}</div>
    <div class="name">${escapeHtml(String(profile.display_name ?? ""))}</div>
    <div class="qr">${qrSvg}</div>
    <div class="instructions">${escapeHtml(tCard("instructions"))}</div>
    <div class="sub-instructions">${escapeHtml(tCard("subInstructions"))}</div>
  </div>
</body>
</html>`;

    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `inline; filename="heali-qr-${profile.id}.html"`,
      },
    });
  } catch (err) {
    console.error("QR generation error:", err);
    return NextResponse.json({ error: t("qrGenerateFailed") }, { status: 500 });
  }
}
