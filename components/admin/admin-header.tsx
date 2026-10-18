"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MessageSquare, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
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
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { fetchPendingCount } from "@/app/(admin)/admin/pending/actions";

// Primary nav — the 7 Figma-confirmed items (RTL order: dashboard nearest the logo).
// Labels are translation keys under the `admin` namespace; module scope has no
// hook, so the label is resolved at render time.
const NAV_ITEMS = [
  { labelKey: "nav.dashboard", href: "/admin" },
  // #73 — Pending Approvals is a top-level item, sitting first among the
  // working sections because it's the queue admin acts from daily.
  { labelKey: "nav.pending", href: "/admin/pending" },
  { labelKey: "nav.treatments", href: "/admin/treatments" },
  { labelKey: "nav.practitioners", href: "/admin/practitioners" },
  { labelKey: "nav.patients", href: "/admin/patients" },
  { labelKey: "nav.categories", href: "/admin/categories" },
  { labelKey: "nav.packages", href: "/admin/packages" },
  { labelKey: "nav.articles", href: "/admin/articles" },
  // Admin requirements 2026-09 — organizations were only in the avatar menu,
  // which read as "there is no organizations section". Finance is new.
  { labelKey: "nav.organizations", href: "/admin/organizations" },
  { labelKey: "nav.finance", href: "/admin/finance" },
] as const;

// Secondary admin sections — kept reachable via the avatar dropdown.
const MORE_ITEMS = [
  // T81 — platform analytics: GMV, funnels, retention, per-therapist drill-down.
  { labelKey: "nav.analytics", href: "/admin/analytics" },
  // Client 2026-09-11 — the Google Analytics dashboard, inside the panel.
  { labelKey: "nav.webAnalytics", href: "/admin/web-analytics" },
  { labelKey: "nav.payouts", href: "/admin/payouts" },
  // Admin requirements 2026-09 — the homepage's main texts, editable.
  { labelKey: "nav.siteContent", href: "/admin/site-content" },
  { labelKey: "nav.reviews", href: "/admin/reviews" },
  { labelKey: "nav.refundRequests", href: "/admin/refund-requests" },
  { labelKey: "nav.specialties", href: "/admin/specialties" },
  // T72 — who submitted a receipt this billing month and who hasn't.
  { labelKey: "nav.invoices", href: "/admin/invoices" },
  { labelKey: "nav.email", href: "/admin/email" },
  { labelKey: "nav.b2bAnalytics", href: "/admin/b2b-analytics" },
  { labelKey: "nav.b2bSettings", href: "/admin/b2b-settings" },
] as const;

interface AdminHeaderProps {
  userName?: string;
  userAvatarUrl?: string;
  userId?: string;
}

export function AdminHeader({
  userName = "",
  userAvatarUrl,
  userId = "",
}: AdminHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("admin");
  const tNav = useTranslations("nav");
  const tMessaging = useTranslations("messaging");

  // #74 — polled rather than realtime: the queue spans five tables, so one
  // cheap count on an interval is simpler than five subscriptions.
  const { data: pendingCount = 0 } = useQuery({
    queryKey: ["admin-pending-count"],
    queryFn: fetchPendingCount,
    refetchInterval: 30_000,
  });

  const isActive = (href: string) => {
    if (href === "/admin") return pathname === "/admin";
    return pathname.startsWith(href);
  };

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border bg-white">
      <div className="mx-auto flex min-h-[64px] max-w-[1440px] items-center justify-between gap-3 px-4 py-2 md:px-8 xl:h-[80px] xl:px-[50px] xl:py-0">
        {/* Left: user controls */}
        <div className="flex min-w-0 items-center gap-2 sm:gap-4 xl:gap-5">
          {/* User dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger className="flex min-w-0 items-center gap-2 outline-none">
              <Avatar className="size-10 xl:size-11">
                <AvatarImage src={userAvatarUrl} />
                <AvatarFallback className="bg-primary/10 text-primary text-sm">
                  {userName.slice(0, 2)}
                </AvatarFallback>
              </Avatar>
              <span className="hidden max-w-[140px] truncate text-[16px] font-sans sm:inline">{userName}</span>
              <ChevronDown className="size-4 text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-[80dvh] w-56 overflow-y-auto">
              {NAV_ITEMS.map((item) => (
                <DropdownMenuItem
                  key={item.href}
                  onClick={() => router.push(item.href)}
                  className="xl:hidden"
                >
                  {t(item.labelKey)}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator className="xl:hidden" />
              {MORE_ITEMS.map((item) => (
                <DropdownMenuItem key={item.href} onClick={() => router.push(item.href)}>
                  {t(item.labelKey)}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => router.push("/admin/settings")}>
                {t("settings.personalArea")}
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

          {/* Icons */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* P3/T1 — the language switch belongs on every header, admin included */}
            <LanguageToggle />
            <NotificationsBell userId={userId} role="admin" variant="dark" />
            <button aria-label={tMessaging("title")} className="text-foreground hover:text-primary transition-colors">
              <MessageSquare className="size-5" />
            </button>
          </div>
        </div>

        {/* Center: nav + Right: logo */}
        <div className="flex min-w-0 items-center gap-4 xl:gap-12">
          {/* Nav items (RTL order) */}
          <nav className="hidden min-w-0 items-center gap-7 overflow-x-auto xl:flex [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "relative text-[17px] text-foreground transition-colors hover:text-primary whitespace-nowrap",
                  isActive(item.href)
                    ? "font-semibold" // Demi-bold
                    : "font-light"
                )}
              >
                {t(item.labelKey)}
                {/* #74 — live count, and it disappears at zero rather than
                    showing a "0" badge. */}
                {item.href === "/admin/pending" && pendingCount > 0 && (
                  <span className="absolute -top-2 -left-4 flex min-w-[20px] items-center justify-center rounded-full bg-destructive px-1.5 text-[11px] font-medium text-white tabular-nums">
                    {pendingCount > 99 ? "99+" : pendingCount}
                  </span>
                )}
              </Link>
            ))}
          </nav>

          {/* Logo */}
          <Logo />
        </div>
      </div>
    </header>
  );
}
