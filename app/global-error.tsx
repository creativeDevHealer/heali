"use client";

import { useEffect, useState } from "react";
import "./globals.css";

/**
 * SOW §15.6 — the last-resort error page, for a failure in the root layout
 * itself. It replaces that layout, so it brings its own <html> and <body>, and
 * there is no NextIntlClientProvider above it.
 *
 * The strings are the existing `errors` ones, read from the message file of the
 * visitor's language (the same cookie i18n/request.ts reads). The file is only
 * loaded here, once this page renders: importing it statically would put every
 * message in the site into the bundle of every page, for a screen that almost
 * never shows. Until it arrives, the page shows a neutral spinner.
 */

type ErrorStrings = {
  errorTitle: string;
  somethingWentWrong: string;
  tryAgain: string;
  backHome: string;
};

type Locale = "he" | "en";

function visitorLocale(): Locale {
  return /(?:^|;\s*)heali_locale=en(?:;|$)/.test(document.cookie) ? "en" : "he";
}

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [loaded, setLoaded] = useState<{ locale: Locale; strings: ErrorStrings } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    console.error(error);
    const locale = visitorLocale();
    const messages = locale === "en" ? import("@/messages/en.json") : import("@/messages/he.json");
    messages
      .then((m) => setLoaded({ locale, strings: m.default.errors }))
      // Nothing to say it with — a bare reload control is all that's left.
      .catch(() => setLoadFailed(true));
  }, [error]);

  const locale = loaded?.locale ?? "he";
  const strings = loaded?.strings;

  return (
    <html lang={locale} dir={locale === "en" ? "ltr" : "rtl"}>
      <body className="bg-background antialiased">
        <main className="flex min-h-screen items-center justify-center px-4">
          <div role="alert" className="w-full max-w-[460px] rounded-[20px] border border-border bg-white p-8 text-center shadow-sm">
            {strings ? (
              <>
                <h1 className="mb-2 text-[24px] font-bold text-black">{strings.errorTitle}</h1>
                <p className="mb-6 text-[16px] text-muted-foreground">{strings.somethingWentWrong}</p>
                <div className="flex flex-col items-stretch justify-center gap-3 sm:flex-row">
                  <button
                    type="button"
                    onClick={reset}
                    className="h-[44px] rounded-[8px] bg-accent px-6 text-[16px] text-black hover:bg-accent/90"
                  >
                    {strings.tryAgain}
                  </button>
                  {/* A full page load on purpose: the app shell is what broke. */}
                  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                  <a
                    href="/"
                    className="inline-flex h-[44px] items-center justify-center rounded-[8px] border border-border bg-white px-6 text-[16px] text-black hover:bg-[#f4f7f7]"
                  >
                    {strings.backHome}
                  </a>
                </div>
                {error.digest && (
                  <p className="mt-6 text-[12px] text-muted-foreground" dir="ltr">
                    {error.digest}
                  </p>
                )}
              </>
            ) : loadFailed ? (
              // A symbol, not words: there is no message file to say it in.
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mx-auto flex size-[56px] items-center justify-center rounded-full bg-accent text-[28px] text-black"
              >
                ↻
              </button>
            ) : (
              <span
                aria-hidden
                className="mx-auto block size-8 animate-spin rounded-full border-[3px] border-primary/20 border-t-primary"
              />
            )}
          </div>
        </main>
      </body>
    </html>
  );
}
