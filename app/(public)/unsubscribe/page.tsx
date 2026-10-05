import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { isValidUnsubscribeToken, marketingOptOutStatus } from "@/lib/email/marketing";
import { UnsubscribeForm } from "./unsubscribe-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("walletMore");
  return { title: t("unsubscribeTitle"), robots: { index: false, follow: false } };
}

/**
 * Unsubscribe from Heali's marketing email — client notes 2026-10-04 (part 3).
 * The link in the lifecycle emails' footer lands here with the account id and
 * its signed token (lib/email/marketing.ts); no sign-in needed. Booking, order
 * and payment emails aren't affected, and the page says so.
 */
export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ u?: string; t?: string }>;
}) {
  const t = await getTranslations("walletMore");
  const { u = "", t: token = "" } = await searchParams;
  const status = isValidUnsubscribeToken(u, token) ? await marketingOptOutStatus(u) : null;

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-12">
      <div className="w-full max-w-[560px] rounded-[20px] border border-border bg-white px-6 py-10">
        {status ? (
          <UnsubscribeForm userId={u} token={token} initiallyOptedOut={status.optedOut} />
        ) : (
          <div className="flex flex-col items-center gap-4 text-center">
            <h1 className="text-[24px] font-semibold text-black md:text-[28px]">{t("invalidLinkTitle")}</h1>
            <p className="max-w-[440px] text-[15px] text-muted-foreground">{t("invalidLinkBody")}</p>
            <Link
              href="/"
              className="inline-flex h-[44px] items-center justify-center rounded-[8px] bg-accent px-6 text-[15px] text-black"
            >
              {t("backHome")}
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
