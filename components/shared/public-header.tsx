"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/shared/logo";
import { MobileNav } from "@/components/shared/mobile-nav";
import { LanguageToggle } from "@/components/shared/language-toggle";
import { useTranslations } from "next-intl";

// Patient notes #69 — main nav for a non-logged-in visitor.
// "בואו נדבר" (/contact) is gone on purpose: note #1 removes every WhatsApp
// entry point in favour of the single floating support button.
const NAV_ITEMS = [
  { key: "discovery", href: "/discovery" },
  { key: "packages", href: "/packages" },
  { key: "articlesNav", href: "/articles" },
  { key: "about", href: "/about" },
] as const;

export function PublicHeader() {
  const pathname = usePathname();
  const t = useTranslations("nav");

  return (
    <header className="sticky top-0 z-50 h-[80px] w-full bg-white">
      {/* h-full on the inner div needs a defined parent height to resolve to a
          real value — without it, clicks were landing on the hero behind us
          because the header collapsed to 0 hit-area in some browsers. */}
      <div className="relative mx-auto flex h-full max-w-[1440px] items-center justify-between px-4 md:px-[60px]">

        {/* RIGHT side in RTL (first in DOM): logo + nav grouped */}
        <div className="flex items-center gap-6 lg:gap-[83px]">
          <Logo />
          <nav className="hidden items-center gap-6 xl:gap-[50px] lg:flex">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "text-[16px] lg:text-[18px] text-foreground transition-colors hover:text-primary whitespace-nowrap leading-[1.2]",
                  pathname.startsWith(item.href) ? "font-medium" : "font-normal"
                )}
              >
                {t(item.key)}
              </Link>
            ))}
            {/* #69 — therapist entry point. Deliberately a text link, not a
                button, so it doesn't compete with the patient CTAs opposite. */}
            <Link
              href="/for-therapists"
              className="text-[16px] lg:text-[18px] font-normal text-primary underline-offset-4 transition-colors hover:underline whitespace-nowrap leading-[1.2]"
            >
              {t("joinAsTherapist")}
            </Link>
          </nav>
        </div>

        {/* LEFT side in RTL (second in DOM): auth buttons (hidden on mobile) */}
        <div className="relative z-[1] hidden items-center gap-[11px] lg:flex">
          {/* P3/T1 — a visitor who can't read Hebrew meets this header first, so
              the switch has to be here rather than only behind a login. */}
          <LanguageToggle />
          <Link
            href="/login"
            className="flex h-[42px] w-[125px] items-center justify-center rounded-full bg-[#7de4a8] text-[16px] text-[#102424] whitespace-nowrap"
          >
            {t("login")}
          </Link>
          <Link
            href="/register"
            className="flex h-[42px] w-[125px] items-center justify-center rounded-full bg-[#f4f7f7] text-[16px] text-[#102424] whitespace-nowrap"
          >
            {t("register")}
          </Link>
        </div>

        {/* Mobile hamburger menu */}
        <MobileNav />

      </div>
    </header>
  );
}
