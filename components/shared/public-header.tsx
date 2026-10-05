"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { loginHrefFor } from "@/lib/auth/return-path";
import { cn } from "@/lib/utils";
import { PAGE_CONTAINER } from "@/components/shared/page-container";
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
  // B2B #2 — entry point to the organisation flow.
  { key: "employeeBenefits", href: "/business" },
] as const;

export function PublicHeader() {
  const pathname = usePathname();
  const t = useTranslations("nav");

  return (
    <header className="sticky top-0 z-50 h-[80px] w-full bg-white">
      {/* The site-wide page container (client notes 2026-10-04 §6), so the
          logo lines up with every page's content. It is `w-full` up to its max
          width, so it never grows with its content — an older centred container
          did, and once the nav outran it the overflow ate one margin and left
          the other, which is what made the header look off-centre. */}
      <div className={cn(PAGE_CONTAINER, "flex h-full items-center justify-between gap-4")}>

        {/* RIGHT side in RTL (first in DOM): logo + nav grouped */}
        <div className="flex min-w-0 items-center gap-6 xl:gap-6">
          <Logo />
          {/* min-w-0 lets this shrink instead of pushing the auth group off the
              edge; the nav scrolls inside itself if it ever runs out of room. */}
          {/* Tighter and a size smaller between 1280px and 1536px (client,
              2026-10-05): at the header's own width the last item used to fall
              off the edge there. 2xl keeps the roomier original scale. */}
          <nav className="hidden min-w-0 items-center gap-5 overflow-x-auto xl:flex xl:gap-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "text-[16px] text-foreground transition-colors hover:text-primary whitespace-nowrap leading-[1.2]",
                  pathname.startsWith(item.href) ? "font-medium" : "font-normal"
                )}
              >
                {t(item.key)}
              </Link>
            ))}
            {/* #69 — therapist entry point. Deliberately a text link, not a
                button, so it doesn't compete with the patient CTAs opposite.
                It is the longest item in the bar and sits last, so it is the
                one an overflow cuts off (client, 2026-10-06) — hence the tight
                spacing around it rather than a shorter wording. */}
            <Link
              href="/for-therapists"
              className="shrink-0 text-[16px] font-normal text-primary underline-offset-4 transition-colors hover:underline whitespace-nowrap leading-[1.2]"
            >
              {t("joinAsTherapist")}
            </Link>
          </nav>
        </div>

        {/* LEFT side in RTL (last in DOM): auth controls, never compressed */}
        <div className="relative z-[1] hidden shrink-0 items-center gap-2 xl:flex">
          {/* P3/T1 — a visitor who can't read Hebrew meets this header first, so
              the switch has to be here rather than only behind a login. */}
          <LanguageToggle />
          <Link
            href={loginHrefFor(pathname)}
            className="flex h-[42px] w-[104px] items-center justify-center rounded-full bg-[#7de4a8] text-[16px] text-[#102424] whitespace-nowrap"
          >
            {t("login")}
          </Link>
          <Link
            href="/register"
            className="flex h-[42px] w-[104px] items-center justify-center rounded-full bg-[#f4f7f7] text-[16px] text-[#102424] whitespace-nowrap"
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
