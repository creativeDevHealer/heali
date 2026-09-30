"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { loginHrefFor } from "@/lib/auth/return-path";
import { Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Logo } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { useTranslations } from "next-intl";

// Mirrors the desktop nav in public-header (#69): /contact dropped per #1,
// therapist entry added.
const NAV_ITEMS = [
  { key: "discovery", href: "/discovery" },
  { key: "packages", href: "/packages" },
  { key: "articlesNav", href: "/articles" },
  { key: "about", href: "/about" },
  // B2B #2 — entry point to the organisation flow.
  { key: "employeeBenefits", href: "/business" },
  { key: "joinAsTherapist", href: "/for-therapists" },
] as const;

export function MobileNav() {
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();
  const t = useTranslations("nav");

  return (
    <>
      {/* Hamburger button — visible only on mobile */}
      <Button
        variant="ghost"
        size="icon-sm"
        className="xl:hidden"
        onClick={() => setIsOpen(true)}
        aria-label={t("openMenu")}
      >
        <Menu className="size-6" />
      </Button>

      {/* Overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 xl:hidden"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Drawer — slides from right (start) in RTL */}
      <div
        className={cn(
          "fixed top-0 right-0 z-50 flex h-full w-[280px] flex-col bg-white shadow-2xl transition-transform duration-300 xl:hidden",
          isOpen ? "translate-x-0" : "translate-x-full"
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-input px-6 py-4">
          <Logo />
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setIsOpen(false)}
            aria-label={t("closeMenu")}
          >
            <X className="size-5" />
          </Button>
        </div>

        {/* Nav items */}
        <nav className="flex flex-col gap-1 px-4 py-4">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setIsOpen(false)}
              className={cn(
                "rounded-[8px] px-4 py-3 text-[16px] transition-colors",
                pathname.startsWith(item.href)
                  ? "bg-primary/10 font-medium text-primary"
                  : "text-foreground hover:bg-muted/20"
              )}
            >
              {t(item.key)}
            </Link>
          ))}
        </nav>

        {/* Auth buttons */}
        <div className="mt-auto flex flex-col gap-3 border-t border-border-input px-6 py-6">
          <Link
            href={loginHrefFor(pathname)}
            onClick={() => setIsOpen(false)}
            className="flex h-12 items-center justify-center rounded-full bg-accent text-[16px] font-semibold text-foreground"
          >
            {t("login")}
          </Link>
          <Link
            href="/register"
            onClick={() => setIsOpen(false)}
            className="flex h-12 items-center justify-center rounded-full bg-muted/20 text-[16px] font-semibold text-foreground"
          >
            {t("register")}
          </Link>
        </div>
      </div>
    </>
  );
}
