import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { localeForUser } from "@/lib/email/locale";
import { directionFor } from "@/i18n/request";
import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import QRCode from "qrcode";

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
      .select("id, qr_code_url, user_id")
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
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://heali.co.il").replace(/\/$/, "");
    const scanUrl = `${siteUrl}/scan/${qrToken}`;

    // Generate QR code as SVG string
    const qrSvg = await QRCode.toString(scanUrl, {
      type: "svg",
      width: 300,
      margin: 2,
      color: { dark: "#21544E", light: "#FFFFFF" },
    });

    // Build a simple printable HTML page that looks like a PDF
    const html = `<!DOCTYPE html>
<html dir="${directionFor(locale)}" lang="${locale}">
<head>
  <meta charset="utf-8">
  <title>${tCard("documentTitle")}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: Arial, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; background: #fff; }
    .card { text-align: center; padding: 48px; border: 2px solid #21544E; border-radius: 20px; max-width: 400px; }
    .logo { font-size: 32px; font-weight: bold; color: #21544E; margin-bottom: 8px; }
    .subtitle { font-size: 14px; color: #666; margin-bottom: 32px; }
    .qr { margin: 0 auto 24px; }
    .qr svg { width: 300px; height: 300px; }
    .instructions { font-size: 16px; color: #21544E; font-weight: 600; margin-bottom: 8px; }
    .sub-instructions { font-size: 13px; color: #999; }
    @media print { body { background: #fff; } .card { border: none; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="logo">Heali</div>
    <div class="subtitle">${tCard("tagline")}</div>
    <div class="qr">${qrSvg}</div>
    <div class="instructions">${tCard("instructions")}</div>
    <div class="sub-instructions">${tCard("subInstructions")}</div>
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
