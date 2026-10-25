"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/shared/logo";
import { CookieSettingsButton } from "@/components/shared/cookie-consent";
import { PAGE_CONTAINER, SECTION_Y } from "@/components/shared/page-container";
import { useDomainHighlights } from "@/lib/queries/practitioners";
import { Youtube, Instagram, Facebook } from "lucide-react";
import { useTranslations } from "next-intl";

/** How many treatment types the footer column lists. */
const TREATMENT_TYPE_COUNT = 5;

// Client notes 2026-10-04 §7 — every one of these used to open the same
// unfiltered /discovery page, so the column looked broken. The column now lists
// the platform's real treatment types (the most-offered first, the same query
// as the homepage carousel) and each opens discovery filtered to it. These
// labels only show until that list arrives, and each one still searches for
// its own treatment (the same free-text search as the hero chips).
const FALLBACK_TREATMENT_TYPES = [
  { key: "typeMassage", query: "עיסוי" },
  { key: "typeReflexology", query: "רפלקסולוגיה" },
  { key: "typeAcupuncture", query: "דיקור" },
  { key: "typeHypnotherapy", query: "היפנו" },
  { key: "typeHerbalMedicine", query: "צמחי מרפא" },
] as const;

const LINKS = [
  { key: "home", href: "/" },
  { key: "discovery", href: "/discovery" },
  { key: "giftTreatments", href: "/packages" },
  { key: "articles", href: "/articles" },
  { key: "about", href: "/about" },
  // Resolved per page below — the homepage section, or the /faq page.
  { key: "faq", href: "/faq" },
] as const;

// The social profiles are configured per deployment. Every icon is shown; one
// whose profile isn't configured yet is a plain icon rather than a link to "#"
// (client notes 2026-10-04 §7). `process.env.NEXT_PUBLIC_*` must be read
// literally for Next to inline it into the browser bundle.
type SocialLink = {
  key: string;
  label: string;
  href: string | undefined;
  Icon: React.ComponentType<{ className?: string }>;
};
const ALL_SOCIAL_LINKS: SocialLink[] = [
  { key: "facebook", label: "Facebook", href: process.env.NEXT_PUBLIC_SOCIAL_FACEBOOK_URL, Icon: Facebook },
  { key: "instagram", label: "Instagram", href: process.env.NEXT_PUBLIC_SOCIAL_INSTAGRAM_URL, Icon: Instagram },
  { key: "tiktok", label: "TikTok", href: process.env.NEXT_PUBLIC_SOCIAL_TIKTOK_URL, Icon: TikTokIcon },
  { key: "youtube", label: "YouTube", href: process.env.NEXT_PUBLIC_SOCIAL_YOUTUBE_URL, Icon: Youtube },
];

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.89-2.89 2.89 2.89 0 012.89-2.89c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 00-.79-.05A6.34 6.34 0 003.15 15.2a6.34 6.34 0 0011.14 4.13V12.9a8.28 8.28 0 005.3 1.91V11.4a4.85 4.85 0 01-3-.71V6.69h3z" />
    </svg>
  );
}

export function PublicFooter() {
  const t = useTranslations("footer");
  const tJoin = useTranslations("becomePractitioner.nav");
  const pathname = usePathname();
  const { data: domains = [] } = useDomainHighlights();

  const treatmentLinks =
    domains.length > 0
      ? domains.slice(0, TREATMENT_TYPE_COUNT).map((d) => ({
          key: d.id,
          label: d.name,
          href: `/discovery?domainId=${encodeURIComponent(d.id)}`,
        }))
      : FALLBACK_TREATMENT_TYPES.map((type) => ({
          key: type.key,
          label: t(type.key),
          href: `/discovery?search=${encodeURIComponent(type.query)}`,
        }));

  // On the homepage the FAQ is a section of the page; anywhere else it opens
  // the /faq page, since a signed-in user's "/" redirects to their own home.
  const hrefFor = (link: (typeof LINKS)[number]) =>
    link.key === "faq" && pathname === "/" ? "/#faq" : link.href;

  return (
    <footer className="bg-[#08190C] text-white">
      <div className={`${PAGE_CONTAINER} ${SECTION_Y}`}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8 md:gap-12">
          {/* Treatment types — first = right in RTL */}
          <div>
            <h3 className="mb-4 md:mb-5 text-[16px] font-semibold text-white/80">
              {t("treatmentTypes")}
            </h3>
            <ul className="space-y-3">
              {treatmentLinks.map((link) => (
                <li key={link.key}>
                  <Link
                    href={link.href}
                    className="text-[14px] font-light text-white/50 hover:text-white transition-colors"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Links — center, no header */}
          <div>
            <ul className="space-y-3 mt-9">
              {LINKS.map((link) => (
                <li key={link.key}>
                  <Link
                    href={hrefFor(link)}
                    className="text-[14px] font-light text-white/50 hover:text-white transition-colors"
                  >
                    {t(link.key)}
                  </Link>
                </li>
              ))}
              {/* Client notes 2026-10-25 — the therapist entry, for everyone.
                  /for-therapists sends a signed-in patient on to join with the
                  account they already have. */}
              <li>
                <Link
                  href="/for-therapists"
                  className="text-[14px] font-light text-white/50 hover:text-white transition-colors"
                >
                  {tJoin("join")}
                </Link>
              </li>
            </ul>
          </div>

          {/* Logo + description — last = left in RTL */}
          <div className="flex flex-col gap-4">
            <Logo light className="h-16 w-[179px]" />
            <p className="text-[13px] font-light text-white/40 leading-relaxed max-w-[320px]">
              {t("blurb")}
            </p>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="mt-10 md:mt-14 flex flex-col-reverse sm:flex-row items-center justify-between gap-4 border-t border-white/10 pt-6">
          {/* Social icons — first = right in RTL. A configured profile is a link;
              the rest show as icons until their link is set. */}
          <div className="flex items-center gap-4">
            {ALL_SOCIAL_LINKS.map(({ key, label, href, Icon }) =>
              href ? (
                <a
                  key={key}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={label}
                  className="text-white/40 hover:text-white transition-colors"
                >
                  <Icon className="size-[18px]" />
                </a>
              ) : (
                <span key={key} role="img" aria-label={label} className="text-white/40">
                  <Icon className="size-[18px]" />
                </span>
              )
            )}
          </div>

          {/* Legal links — second = left in RTL */}
          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6 text-[13px] text-white/40">
            <Link href="/accessibility" className="hover:text-white transition-colors">{t("accessibility")}</Link>
            <Link href="/privacy" className="hover:text-white transition-colors">{t("privacy")}</Link>
            <Link href="/terms" className="hover:text-white transition-colors">{t("terms")}</Link>
            {/* Privacy Policy §15.3 — the cookie choice can be changed at any time. */}
            <CookieSettingsButton className="hover:text-white transition-colors" />
            <span>© 2025 Heali</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
