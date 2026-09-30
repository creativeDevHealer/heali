"use client";

import Link from "next/link";
import { Logo } from "@/components/shared/logo";
import { CookieSettingsButton } from "@/components/shared/cookie-consent";
import { Youtube, Instagram, Facebook } from "lucide-react";
import { useTranslations } from "next-intl";

// Display-only labels — every entry links to the unfiltered /discovery page, so
// nothing here is matched against a domain name and all five are translatable.
const TREATMENT_TYPES = [
  "typeMassage",
  "typeReflexology",
  "typeAcupuncture",
  "typeHypnotherapy",
  "typeHerbalMedicine",
] as const;

const LINKS = [
  { key: "home", href: "/" },
  { key: "discovery", href: "/discovery" },
  { key: "giftTreatments", href: "/packages" },
  { key: "articles", href: "/articles" },
  { key: "about", href: "/about" },
  { key: "faq", href: "/#faq" },
] as const;

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.89-2.89 2.89 2.89 0 012.89-2.89c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 00-.79-.05A6.34 6.34 0 003.15 15.2a6.34 6.34 0 0011.14 4.13V12.9a8.28 8.28 0 005.3 1.91V11.4a4.85 4.85 0 01-3-.71V6.69h3z" />
    </svg>
  );
}

export function PublicFooter() {
  const t = useTranslations("footer");

  return (
    <footer className="bg-[#08190C] text-white">
      <div className="w-full px-4 md:px-[40px] xl:px-[60px] py-10 md:py-16">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8 md:gap-12">
          {/* Treatment types — first = right in RTL */}
          <div>
            <h3 className="mb-4 md:mb-5 text-[16px] font-semibold text-white/80">
              {t("treatmentTypes")}
            </h3>
            <ul className="space-y-3">
              {TREATMENT_TYPES.map((typeKey) => (
                <li key={typeKey}>
                  <Link
                    href="/discovery"
                    className="text-[14px] font-light text-white/50 hover:text-white transition-colors"
                  >
                    {t(typeKey)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Links — center, no header */}
          <div>
            <ul className="space-y-3 mt-9">
              {LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-[14px] font-light text-white/50 hover:text-white transition-colors"
                  >
                    {t(link.key)}
                  </Link>
                </li>
              ))}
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
          {/* Social icons — first = right in RTL */}
          <div className="flex items-center gap-4">
            <Link href="#" aria-label="Facebook" className="text-white/40 hover:text-white transition-colors">
              <Facebook className="size-[18px]" />
            </Link>
            <Link href="#" aria-label="Instagram" className="text-white/40 hover:text-white transition-colors">
              <Instagram className="size-[18px]" />
            </Link>
            <Link href="#" aria-label="TikTok" className="text-white/40 hover:text-white transition-colors">
              <TikTokIcon className="size-[18px]" />
            </Link>
            <Link href="#" aria-label="YouTube" className="text-white/40 hover:text-white transition-colors">
              <Youtube className="size-[18px]" />
            </Link>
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
