import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Home, Users, BarChart3, Wallet, CalendarClock, UserCog, Send, ExternalLink } from "lucide-react";
import { Logo } from "@/components/shared/logo";
import { LanguageToggle } from "@/components/shared/language-toggle";
import { fetchMyOrg } from "../actions";

/**
 * Org dashboard shell — B2B notes #17–#18.
 *
 * Five sidebar panels plus the persistent "send a gift" action in the topbar.
 * Access is decided here rather than in middleware because org membership
 * lives in `org_members`, not on `users.role`.
 */

const SIDEBAR = [
  { href: "/business/dashboard", labelKey: "home", Icon: Home },
  { href: "/business/dashboard/employees", labelKey: "employees", Icon: Users },
  { href: "/business/dashboard/reports", labelKey: "reports", Icon: BarChart3 },
  { href: "/business/dashboard/budget", labelKey: "budget", Icon: Wallet },
  { href: "/business/dashboard/retainer", labelKey: "retainer", Icon: CalendarClock },
  { href: "/business/dashboard/team", labelKey: "team", Icon: UserCog },
] as const;

export default async function BusinessDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const t = await getTranslations("business.dashboard");
  const org = await fetchMyOrg();
  // Not a member of any org — send them to register rather than showing an
  // empty dashboard they can't populate.
  if (!org) redirect("/business/register");

  return (
    <div className="min-h-screen bg-background">
      {/* #18 — topbar carries one persistent action */}
      <header className="sticky top-0 z-40 border-b border-border bg-white">
        <div className="mx-auto flex h-[72px] max-w-[1400px] items-center justify-between px-4 md:px-8">
          <div className="flex items-center gap-4">
            <Logo href="/business/dashboard" />
            <span className="hidden text-[15px] text-muted-foreground sm:inline">
              {org.tradeName || org.legalName}
            </span>
          </div>
          <div className="flex items-center gap-3">
            {/* Client notes, 2026-09-17 — the org area had no way back to the
                Heali site. */}
            <Link
              href="/"
              className="hidden items-center gap-1.5 text-[14px] text-primary hover:underline sm:flex"
            >
              <ExternalLink className="size-4" />
              {t("backToSite")}
            </Link>
            {/* P3/T1 — every header carries the language switch. Client notes
                2026-10-25: on phones it squeezed the send button into two
                lines and its own letters stacked, so on phones it moves into
                the section grid below. */}
            <LanguageToggle className="hidden sm:flex" />
            <Link
              href="/business/send"
              className="flex min-h-[42px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] bg-accent px-3 text-center text-[14px] font-medium leading-tight text-[#102424] sm:px-5 sm:text-[15px]"
            >
              <Send className="size-4" />
              <span>{t("sendGift")}</span>
            </Link>
          </div>
        </div>
        {/* Client notes 2026-10-25 — a sideways-scrolling row hid half the
            sections off-screen on phones; every section is visible now. */}
        <nav className="mx-auto grid max-w-[1400px] grid-cols-2 gap-2 border-t border-border/70 px-4 py-2 sm:grid-cols-3 lg:hidden">
          {SIDEBAR.map(({ href, labelKey, Icon }) => (
            <Link
              key={href}
              href={href}
              className="flex min-h-10 min-w-0 items-center gap-2 rounded-[10px] bg-muted/30 px-3 text-[14px] leading-tight text-foreground"
            >
              <Icon className="size-4 text-primary" />
              {t(`nav.${labelKey}`)}
            </Link>
          ))}
          <div className="col-span-2 flex justify-center sm:hidden">
            <LanguageToggle />
          </div>
        </nav>
      </header>

      <div className="mx-auto flex max-w-[1400px] gap-8 px-4 py-5 md:px-8 md:py-8">
        {/* Sidebar sits first in the DOM so it renders on the visual right */}
        <aside className="hidden w-[220px] shrink-0 lg:block">
          <nav className="sticky top-[96px] flex flex-col gap-1">
            {SIDEBAR.map(({ href, labelKey, Icon }) => (
              <Link
                key={href}
                href={href}
                className="flex items-center gap-3 rounded-[10px] px-3 py-2.5 text-[15px] text-foreground transition-colors hover:bg-white"
              >
                <Icon className="size-4 text-primary" />
                {t(`nav.${labelKey}`)}
              </Link>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
