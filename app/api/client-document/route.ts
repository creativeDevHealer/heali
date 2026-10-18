import { NextResponse } from "next/server";
import { getSignedClientDocumentUrl } from "@/lib/storage/signed-client-document-url";

export async function GET(request: Request) {
  const path = new URL(request.url).searchParams.get("path") ?? "";
  const result = await getSignedClientDocumentUrl(path);
  if (!result.url) {
    return new NextResponse(null, {
      status: result.error === "not authenticated" ? 401 : 404,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const response = NextResponse.redirect(result.url);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
