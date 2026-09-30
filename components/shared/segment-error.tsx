"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

/**
 * The body of a route group's error.tsx — SOW §15.6. Rendered inside the
 * group's layout, so the header (and on public pages the footer) stay and the
 * visitor can navigate away; only the page area is replaced.
 *
 * Direction comes from <html>, like every other page: no `dir` here.
 */
export function SegmentError({
  error,
  reset,
  homeHref,
  homeLabel,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  /** Where "back" goes — the home of whoever uses this part of the site. */
  homeHref: string;
  homeLabel: string;
}) {
  const t = useTranslations("errors");
  const tPlus = useTranslations("contentPlus.errorPages");

  useEffect(() => {
    // The server already logged it with the digest; this is the browser's copy.
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-12">
      <div role="alert" className="w-full max-w-[460px] rounded-[20px] border border-border bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex size-[56px] items-center justify-center rounded-full bg-destructive/10">
          <AlertTriangle className="size-7 text-destructive" aria-hidden />
        </div>
        <h1 className="mb-2 text-[24px] font-bold text-black">{t("errorTitle")}</h1>
        <p className="mb-6 text-[16px] text-muted-foreground">{t("somethingWentWrong")}</p>
        <div className="flex flex-col items-stretch justify-center gap-3 sm:flex-row">
          <Button onClick={reset} className="h-[44px] bg-accent px-6 text-black hover:bg-accent/90">
            {t("tryAgain")}
          </Button>
          <Link
            href={homeHref}
            className="inline-flex h-[44px] items-center justify-center rounded-[8px] border border-border bg-white px-6 text-[15px] text-black hover:bg-[#f4f7f7]"
          >
            {homeLabel}
          </Link>
        </div>
        {error.digest && (
          // Something the visitor can quote to support; matches the server log.
          <p className="mt-6 text-[12px] text-muted-foreground" dir="ltr">
            {tPlus("reference", { digest: error.digest })}
          </p>
        )}
      </div>
    </div>
  );
}

/** A route group's loading.tsx — the page area only, inside the layout. */
export function SegmentLoading() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Spinner size="lg" />
    </div>
  );
}
