"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Languages } from "lucide-react";
import { cn } from "@/lib/utils";
import { setLocale } from "@/app/(public)/locale-actions";

/**
 * EN / עב switch — patient note P3, therapist note T1.
 *
 * Writing the cookie server-side and refreshing is what makes the whole tree
 * re-render in the new locale *and* flip `dir` on `<html>`; a client-only
 * toggle would leave every Server Component rendering the old language.
 *
 * `router.refresh()` is normally banned in this codebase because it's a slow
 * substitute for a cache update after a mutation. This is the one case it's
 * the right tool: the change is a document-level re-render, not a data update,
 * and there is no cache entry that could express it.
 *
 * The blanket `invalidateQueries()` is the other deliberate exception. Server
 * actions resolve treatment names, package names and B2B labels in the reader's
 * language, so a language switch invalidates every cached response that carries
 * copy — not one entity. Listing keys instead would mean naming a dozen of them
 * and silently serving the old language from whichever one was forgotten.
 */
export function LanguageToggle({ className }: { className?: string }) {
  const locale = useLocale();
  const t = useTranslations("sharedUi");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [isPending, startTransition] = useTransition();

  const switchTo = (next: "he" | "en") => {
    if (next === locale) return;
    startTransition(async () => {
      await setLocale(next);
      await queryClient.invalidateQueries();
      router.refresh();
    });
  };

  return (
    <div
      className={cn(
        "flex items-center gap-1 rounded-full border border-border-input bg-white p-0.5",
        isPending && "opacity-60",
        className
      )}
      role="group"
      aria-label={t("languageSwitcher")}
    >
      <Languages className="ms-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      {(
        [
          { key: "he", label: "עב" },
          { key: "en", label: "EN" },
        ] as const
      ).map((option) => (
        <button
          key={option.key}
          type="button"
          onClick={() => switchTo(option.key)}
          aria-pressed={locale === option.key}
          disabled={isPending}
          className={cn(
            "rounded-full px-2.5 py-1 text-[13px] transition-colors",
            locale === option.key
              ? "bg-primary font-medium text-white"
              : "text-foreground hover:bg-muted"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
