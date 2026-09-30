import type { Metadata } from "next";
import { Poppins } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { directionFor } from "@/i18n/request";
import { Providers } from "@/components/providers";
import { FloatingWhatsApp } from "@/components/shared/floating-whatsapp";
import { HealiAssistant } from "@/components/shared/heali-assistant";
import { Toaster } from "@/components/ui/sonner";
import { GoogleAnalytics } from "@/components/analytics/google-analytics";
import { VisitTracker } from "@/components/analytics/visit-tracker";
import { CookieConsent } from "@/components/shared/cookie-consent";
import { MarketingPixels } from "@/components/analytics/marketing-pixels";
import { SkipLink } from "@/components/accessibility/skip-link";
import { AccessibilityMenu } from "@/components/accessibility/accessibility-menu";
import { A11Y_INIT_SCRIPT } from "@/components/accessibility/preferences";
import "./globals.css";
import "@/components/accessibility/accessibility.css";

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

// The tab title and the search-engine snippet follow the viewer's locale, so
// they can't be a static object — they need the request's messages.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("sharedUi");

  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const messages = await getMessages();

  return (
    // P3/T1 — Hebrew renders RTL, English LTR. Hebrew stays the default, so
    // the direction only changes for a viewer who explicitly picked English.
    <html lang={locale} dir={directionFor(locale)} suppressHydrationWarning>
      <body className={`${poppins.variable} antialiased`} suppressHydrationWarning>
        {/* Accessibility statement 16.09.2026 — a returning visitor's
            accessibility settings go on <html> before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: A11Y_INIT_SCRIPT }} />
        <NextIntlClientProvider messages={messages}>
          {/* The first focusable element on every page. */}
          <SkipLink />
          <Providers>
            {children}
            {/* P2 / P6–P8 — the assistant is reachable from every screen, not
                only from the questionnaire it hands off to. */}
            <HealiAssistant />
            {/* #1 — one support entry point, present on every screen */}
            <FloatingWhatsApp />
            {/* Client, 2026-09-16 — the cookie notice, with a link to the
                privacy policy. */}
            <CookieConsent />
          </Providers>
          <AccessibilityMenu />
        </NextIntlClientProvider>
        <Toaster position="top-center" richColors />
        <GoogleAnalytics />
        {/* Privacy Policy §15 — loads only after marketing consent. */}
        <MarketingPixels />
        {/* T81 — one ping a day, so admin can see visitors split therapist/patient */}
        <VisitTracker />
      </body>
    </html>
  );
}
