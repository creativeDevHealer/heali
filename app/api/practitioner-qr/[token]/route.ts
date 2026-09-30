import { createAdminClient } from "@/lib/supabase/admin";
import { practitionerScanUrl, QR_STYLE } from "@/lib/qr/practitioner-qr";
import { NextResponse } from "next/server";
import QRCode from "qrcode";

/** Tokens are UUIDs (approval mints them with crypto.randomUUID). */
const TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A therapist's QR code as a PNG — PRD §9.3.
 *
 * The approval email used to embed the code as a data: URL, which Gmail and
 * Outlook strip, so the therapist received an email without the one thing it
 * was for. It now links here (see practitionerQrImageUrl). No session: an
 * email client fetches it, often through its own image proxy. The token is all
 * it needs, and the image reveals nothing the token doesn't — it encodes the
 * scan URL, which contains the token. An unknown token gets a 404, so this is
 * no way to mint codes for tokens that don't exist.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  // Linked as "<token>.png" so mail clients see an image address.
  const token = raw.replace(/\.png$/i, "");
  if (!TOKEN_PATTERN.test(token)) {
    return new NextResponse(null, { status: 404 });
  }

  try {
    const { data: profile } = await createAdminClient()
      .from("practitioner_profiles")
      .select("id")
      .eq("qr_code_url", token)
      .maybeSingle();
    if (!profile) return new NextResponse(null, { status: 404 });

    const png = await QRCode.toBuffer(practitionerScanUrl(token), {
      type: "png",
      width: 480,
      ...QR_STYLE,
    });

    return new NextResponse(new Uint8Array(png), {
      headers: {
        "Content-Type": "image/png",
        // The code never changes for a token, so image proxies may keep it.
        "Cache-Control": "public, max-age=86400, immutable",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (err) {
    console.error("[practitioner-qr/png] generation failed:", err);
    return new NextResponse(null, { status: 500 });
  }
}
