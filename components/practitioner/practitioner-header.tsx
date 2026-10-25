"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronDown, MessageCircle } from "lucide-react";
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

// Therapist notes #56 — main navigation for a connected therapist.
// Labels are keys into the `practitioner.nav` namespace, resolved at render.
const NAV_ITEMS = [
  { labelKey: "myClinic", href: "/dashboard" },
  { labelKey: "myPatients", href: "/my-patients" },
  { labelKey: "myCalendar", href: "/availability" },
  { labelKey: "myContent", href: "/practitioner-articles" },
  { labelKey: "myReviews", href: "/my-reviews" },
  // T57 — standalone nav item, not nested under the profile.
  { labelKey: "myIncome", href: "/income" },
] as const;

interface PractitionerHeaderProps {
  userName?: string;
  userAvatarUrl?: string;
  userId?: string;
  /**
   * True for a patient who also joined as a therapist (client notes
   * 2026-10-25) — the menu then leads back to their patient area too.
   */
  isAlsoPatient?: boolean;
}

export function PractitionerHeader({
  userName = "",
  userAvatarUrl,
  userId = "",
  isAlsoPatient = false,
}: PractitionerHeaderProps) {
  const t = useTranslations("practitioner");
  const tJoin = useTranslations("becomePractitioner.nav");
  const tNav = useTranslations("nav");
  const pathname = usePathname();
  const router = useRouter();
  // Client notes 2026-10-25 — during onboarding none of these pages is open
  // yet (middleware sends them back to the wizard), so the bar only confused.
  const showNav = !pathname.startsWith("/practitioner-onboarding");

  return (
    <header className="sticky top-0 z-50 w-full">
      {/* Top bar — dark teal */}
      <div className="min-h-[60px] w-full bg-primary">
        <div className={cn(PAGE_CONTAINER, "flex h-full items-center justify-between")}>
          {/* RIGHT in RTL — first in DOM (#37: the icons were sitting on the
              right and the logo on the left, which is inverted for RTL) */}
          {/* #4 — for a logged-in therapist the logo goes to My Clinic.
              Pointing at "/" bounced through middleware into onboarding. */}
          <Logo href="/dashboard" light />
          {/* LEFT in RTL — last in DOM: notifications, messages, avatar */}
          <div className="flex items-center gap-2 sm:gap-4">
            <NotificationsBell userId={userId} role="practitioner" variant="light" />
            {/* P3/T1 — language switch */}
            <LanguageToggle className="hidden md:flex" />

            {/* #38 — conversation with the patient; the icon was absent. */}
            <Link
              href="/practitioner-messages"
              aria-label={t("nav.myMessages")}
              title={t("nav.myMessages")}
              className={cn(
                "flex size-9 items-center justify-center rounded-full transition-colors hover:bg-white/10",
                pathname.startsWith("/practitioner-messages") ? "text-accent" : "text-white"
              )}
            >
              <MessageCircle className="size-5" />
            </Link>

            {/* Profile dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger className="flex items-center gap-2 outline-none">
                <Avatar className="size-9 cursor-pointer">
                  <AvatarImage src={userAvatarUrl} />
                  <AvatarFallback className="bg-white/20 text-white text-sm">
                    {userName.slice(0, 2)}
                  </AvatarFallback>
                </Avatar>
                <ChevronDown className="size-4 text-white/70" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 max-w-[calc(100vw-32px)]">
                <DropdownMenuItem onClick={() => router.push("/profile")}>
                  {t("personalArea")}
                </DropdownMenuItem>
                {/* Their bookings, wallet and packages live on the patient
                    side of the same account. */}
                {isAlsoPatient && (
                  <DropdownMenuItem onClick={() => router.push("/home")}>
                    <span className="whitespace-normal">{tJoin("patientArea")}</span>
                  </DropdownMenuItem>
                )}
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
      </div>

      {/* Nav bar — white. Client notes 2026-10-25: on phones the single
          scrolling row cut the last label mid-word ("הבי…") with no sign it
          scrolled, so phones get the six items as a 3×2 grid instead. */}
      {showNav && (
      <div className="w-full border-b border-border bg-white">
        <div className={cn(PAGE_CONTAINER, "flex min-h-[50px] items-center")}>
          <nav className="grid w-full grid-cols-3 gap-x-2 gap-y-1 py-2 md:flex md:w-auto md:min-w-0 md:items-center md:gap-10 md:py-3">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === "/dashboard"
                  ? pathname === item.href
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "relative py-1 text-center text-[13px] text-foreground transition-colors hover:text-primary whitespace-nowrap pb-[2px] md:shrink-0 md:py-0 md:text-start md:text-[16px]",
                    active ? "font-semibold" : "font-light"
                  )}
                >
                  {t(`nav.${item.labelKey}`)}
                  {active && (
                    <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-accent rounded-full" />
                  )}
                </Link>
              );
            })}
          </nav>
        </div>
      </div>
      )}
    </header>
  );
}
