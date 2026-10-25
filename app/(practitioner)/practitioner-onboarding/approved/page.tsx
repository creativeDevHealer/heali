import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CheckCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient, getUser } from "@/lib/supabase/server";

/**
 * Client notes 2026-10-25 — the same message as the approval email: a
 * greeting that follows the therapist's gender, the QR wording the client
 * gave, and links to the site, their public profile and the agreement. A
 * Server Component now, since the profile id and gender come from the session.
 */
export default async function AccountApprovedPage() {
  const t = await getTranslations("onboarding.practitioner");
  const tApproved = await getTranslations("practitionerApproved");

  const user = await getUser();
  const { data: profile } = user
    ? await (await createClient())
        .from("practitioner_profiles")
        .select("id, gender")
        .eq("user_id", user.id)
        .maybeSingle()
    : { data: null };

  const welcome =
    profile?.gender === "female"
      ? tApproved("welcomeFemale")
      : profile?.gender === "male"
        ? tApproved("welcomeMale")
        : tApproved("welcomeNeutral");

  const links = [
    { href: "/", label: tApproved("linkSite") },
    ...(profile?.id
      ? [{ href: `/practitioners/${profile.id as string}`, label: tApproved("linkProfile") }]
      : []),
    { href: "/practitioner-agreement", label: tApproved("linkAgreement") },
  ];

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10 sm:px-6">
      <div className="flex w-full max-w-[460px] flex-col items-center text-center">
        {/* Illustration */}
        <div className="mb-6 flex size-32 items-center justify-center rounded-full bg-accent/20 sm:mb-8 sm:size-44">
          <CheckCircle className="size-14 text-primary sm:size-20" />
        </div>

        <p className="text-[18px] font-semibold text-primary">{welcome}</p>
        <h1 className="mt-2 text-[30px] font-semibold leading-tight text-foreground sm:text-[40px]">
          {t("approvedTitle")}
        </h1>
        <p className="mt-4 text-[16px] font-light leading-relaxed text-[#666] sm:text-[18px]">
          {t("approvedBody")}
        </p>

        {/* QR download link */}
        <a
          href="/api/practitioner-qr"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-6 text-[18px] font-bold text-[#2563EB] underline hover:text-[#2563EB]/80"
        >
          {t("approvedDownloadQr")}
        </a>

        <nav aria-label={tApproved("linksLabel")} className="mt-6 w-full">
          <ul className="flex flex-col items-center gap-2 text-[16px]">
            {links.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-primary underline underline-offset-4 hover:text-primary/80"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <Button asChild variant="accent" className="mt-8 w-full max-w-[331px]">
          <Link href="/dashboard">{t("approvedEnter")}</Link>
        </Button>
      </div>
    </div>
  );
}
