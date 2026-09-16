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
import "./globals.css";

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
        <NextIntlClientProvider messages={messages}>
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
        </NextIntlClientProvider>
        <Toaster position="top-center" richColors />
        <GoogleAnalytics />
        {/* T81 — one ping a day, so admin can see visitors split therapist/patient */}
        <VisitTracker />
      </body>
    </html>
  );
}
