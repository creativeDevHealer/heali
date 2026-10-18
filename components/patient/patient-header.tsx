"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronDown, Heart, MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { PAGE_CONTAINER } from "@/components/shared/page-container";
import { Logo } from "@/components/shared/logo";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { signOut } from "@/app/(public)/auth/actions";
import { NotificationsBell } from "@/components/shared/notifications-bell";
import { LanguageToggle } from "@/components/shared/language-toggle";

// Patient notes #70 — text links in the main nav for a logged-in patient.
// "דף בית" is deliberately absent: the home page is reached via the logo (#69).
// Labels are keys into the shared `nav` namespace, resolved at render.
const NAV_ITEMS = [
  { labelKey: "discovery", href: "/discovery" },
  { labelKey: "packages", href: "/packages" },
  { labelKey: "articles", href: "/articles" },
  { labelKey: "about", href: "/about" },
  // B2B #2 — the homepage swaps this header in for a signed-in patient, so the
  // org entry point has to live here too or it vanishes the moment anyone
  // logs in.
  { labelKey: "employeeBenefits", href: "/business" },
  { labelKey: "myTreatments", href: "/my-treatments" },
  { labelKey: "myWallet", href: "/wallet" },
] as const;

// Patient notes #67, #68 — messages and saved-therapists were only reachable
// from the avatar dropdown; both need to be first-class icons in the bar.
// Labels are keys into the `patient.nav` namespace.
const ICON_LINKS = [
  { href: "/patient-messages", labelKey: "myMessages", Icon: MessageCircle },
  { href: "/favorites", labelKey: "savedPractitioners", Icon: Heart },
] as const;

interface PatientHeaderProps {
  userName?: string;
  userAvatarUrl?: string;
  userId?: string;
  points?: number;
}

export function PatientHeader({
  userName = "",
  userAvatarUrl,
  userId = "",
  points = 0,
}: PatientHeaderProps) {
  const t = useTranslations("patient.nav");
  const tNav = useTranslations("nav");
  const pathname = usePathname();
  const router = useRouter();

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border bg-white">
      {/* The site-wide page container, same as the guest header — the logo
          lines up with every page's content (client notes 2026-10-04 §6). */}
      <div className={cn(PAGE_CONTAINER, "flex min-h-[64px] items-center justify-between gap-3 py-2 lg:h-[80px] lg:py-0")}>
        {/* RIGHT side in RTL: logo + nav */}
        <div className="flex min-w-0 items-center gap-6 xl:gap-10 2xl:gap-[60px]">
          {/* #5 — for a logged-in patient the logo is their home. Pointing at
              "/" would bounce through middleware to /onboarding. */}
          <Logo href="/home" />
          {/* min-w-0 lets the nav shrink rather than pushing the user controls
              off the edge; it scrolls inside itself if room runs out. */}
          <nav className="hidden min-w-0 items-center gap-5 overflow-x-auto lg:flex 2xl:gap-[40px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "text-[16px] text-foreground transition-colors hover:text-primary whitespace-nowrap",
                  pathname.startsWith(item.href) ? "font-medium" : "font-normal"
                )}
              >
                {tNav(item.labelKey)}
              </Link>
            ))}
          </nav>
        </div>

        {/* LEFT side in RTL: user controls */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-4">
          {/* Notifications */}
          <NotificationsBell userId={userId} role="patient" variant="dark" />
          {/* P3/T1 — language switch */}
          <LanguageToggle className="hidden md:flex" />

          {/* Messages + saved therapists. DOM order is icon order right-to-left,
              so bell / messages / heart / avatar reads as #70 lists them. */}
          {ICON_LINKS.map(({ href, labelKey, Icon }) => (
            <Link
              key={href}
              href={href}
              aria-label={t(labelKey)}
              title={t(labelKey)}
              className={cn(
                "hidden size-[40px] items-center justify-center rounded-full transition-colors hover:bg-muted sm:flex",
                pathname.startsWith(href) ? "text-primary" : "text-foreground"
              )}
            >
              <Icon className="size-5" />
            </Link>
          ))}

          {/* Points badge */}
          {points > 0 && (
            <div className="hidden md:flex items-center gap-1.5 h-[36px] px-4 rounded-[8px] bg-primary text-white text-[14px]">
              <span>{t("points", { count: points })}</span>
            </div>
          )}

          {/* User dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger className="flex items-center gap-2 outline-none">
              <Avatar className="size-[44px]">
                <AvatarImage src={userAvatarUrl} />
                <AvatarFallback className="bg-primary/10 text-primary text-sm">
                  {userName.slice(0, 2)}
                </AvatarFallback>
              </Avatar>
              <span className="hidden md:inline text-[16px] text-foreground">{userName}</span>
              <ChevronDown className="size-4 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={() => router.push("/patient-profile")}>
                {t("personalArea")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => router.push("/favorites")}>
                {t("myFavorites")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => signOut()}
                className="text-destructive focus:text-destructive"
              >
                {tNav("logout")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <nav className={cn(PAGE_CONTAINER, "flex min-h-[44px] items-center gap-4 overflow-x-auto border-t border-border/60 py-2 lg:hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden")}>
        {NAV_ITEMS.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              "shrink-0 text-[14px] text-foreground transition-colors hover:text-primary whitespace-nowrap",
              pathname.startsWith(item.href) ? "font-medium text-primary" : "font-normal"
            )}
          >
            {tNav(item.labelKey)}
          </Link>
        ))}
        {ICON_LINKS.map(({ href, labelKey, Icon }) => (
          <Link
            key={href}
            href={href}
            aria-label={t(labelKey)}
            title={t(labelKey)}
            className={cn(
              "flex size-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-muted sm:hidden",
              pathname.startsWith(href) ? "text-primary" : "text-foreground"
            )}
          >
            <Icon className="size-5" />
          </Link>
        ))}
      </nav>
    </header>
  );
}
