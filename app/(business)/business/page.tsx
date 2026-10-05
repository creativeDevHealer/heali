import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ArrowLeft, CalendarClock, Gift, Users, BarChart3, Send } from "lucide-react";
import { SiteHeader } from "@/components/shared/site-header";
import { PublicFooter } from "@/components/shared/public-footer";
import { ORG_HOME } from "@/lib/business/membership";
import { fetchBusinessRegistrationState } from "./actions";
import {
  fetchB2bSettings,
  localisedGiftPackage,
  localisedLandingCard,
  landingCopyResolver,
} from "@/lib/settings/b2b";
import type { Locale } from "@/i18n/request";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("business.landing");
  return { title: t("metaTitle"), description: t("metaDescription") };
}

/**
 * Business landing page — B2B notes #3–#13.
 *
 * Its job is to get an HR decision-maker to register. The package cards each
 * carry the gift type into the wizard (#11), so "I saw this package" and
 * "I sent it" are as few steps apart as possible.
 */

const STEPS = [
  { Icon: Users, key: "signUp" },
  { Icon: Gift, key: "chooseBenefit" },
  { Icon: Send, key: "employeeBooks" },
] as const;

/**
 * The bullet lists under each model card. Deliberately not admin-editable:
 * #99 covers the card copy, and these describe how the product actually
 * behaves — changing them without changing the product would be a lie.
 */
const MODEL_POINT_KEYS: Record<string, string[]> = {
  "one-time": ["selectEmployees", "scheduleAhead", "autoInvoice"],
  retainer: ["autoCharge", "pauseAnytime"],
};

const FEATURES = [
  { Icon: Users, key: "employees" },
  { Icon: BarChart3, key: "reports" },
  { Icon: CalendarClock, key: "smartSending" },
] as const;

export default async function BusinessLandingPage() {
  const t = await getTranslations("business.landing");
  // #99 — cards, packages and the retainer minimum all come from admin
  // settings, so marketing copy changes without a deploy. That copy is data
  // rather than message keys, so it carries its own English and falls back to
  // the Hebrew when nobody has translated a card yet.
  const locale = (await getLocale()) as Locale;
  const settings = await fetchB2bSettings();
  // #99 — admin overrides sit on top of the message files; an untouched slot
  // renders exactly the shipped copy.
  const copy = landingCopyResolver(settings.landingCopy, locale);
  const models = settings.landingCards.map((card) => ({
    key: card.key,
    ...localisedLandingCard(card, locale),
    points: [
      ...(card.key === "retainer"
        ? [t("models.retainerMinimum", { amount: settings.minRetainerAmount })]
        : []),
      ...(MODEL_POINT_KEYS[card.key] ?? []).map((point) => t(`models.points.${point}`)),
    ],
  }));
  const packages = settings.giftPackages.map((pkg) => ({
    key: pkg.key,
    ...localisedGiftPackage(pkg, locale),
  }));
  // Client notes 2026-10-04 — a signed-in visitor keeps their session and
  // their own header here, registers the organisation with the account they
  // already have, and an existing org member goes straight to its dashboard.
  const visitor = await fetchBusinessRegistrationState();
  const tAccount = await getTranslations("accountFix");
  const tRegister = await getTranslations("business.register");

  return (
    <>
      <SiteHeader />

      <main className="bg-background">
        {/* #4 — hero */}
        <section className="mx-auto flex max-w-[1440px] flex-col gap-6 px-4 py-16 md:px-[40px] xl:px-[60px] md:py-24">
          <h1 className="max-w-[18ch] text-[36px] font-bold leading-tight text-foreground md:text-[56px]">
            {copy("heroTitle", t("hero.title"))}
          </h1>
          <p className="max-w-[52ch] text-[18px] font-light text-[#666] md:text-[20px]">
            {copy("heroSubtitle", t("hero.subtitle"))}
          </p>
          <div className="flex flex-wrap gap-3">
            {visitor.orgName ? (
              /* Already runs an organisation — its dashboard, not sign-up. */
              <Link
                href={ORG_HOME}
                className="flex h-[48px] items-center justify-center gap-2 rounded-[10px] bg-primary px-7 text-[16px] font-medium text-white transition-colors hover:bg-primary/90"
              >
                {tRegister("toDashboard")}
                <ArrowLeft className="size-4 ltr:order-first" />
              </Link>
            ) : (
              <Link
                href="/business/register"
                className="flex h-[48px] items-center justify-center gap-2 rounded-[10px] bg-primary px-7 text-[16px] font-medium text-white transition-colors hover:bg-primary/90"
              >
                {copy("ctaRegister", t("hero.ctaRegister"))}
                {/* The arrow sits on the visual LEFT in both languages. In Hebrew
                    that falls out of DOM order; in English `order-first` moves it
                    there without flipping the flex axis, which would drag the
                    whole group to the other edge. */}
                <ArrowLeft className="size-4 ltr:order-first" />
              </Link>
            )}
            {/* Org login is for visitors; someone signed in is already in. */}
            {!visitor.signedIn && (
              <Link
                href="/business/login"
                className="flex h-[48px] items-center justify-center rounded-[10px] bg-[#f4f7f7] px-7 text-[16px] text-foreground transition-colors hover:bg-[#e8eeee]"
              >
                {copy("ctaLogin", t("hero.ctaLogin"))}
              </Link>
            )}
          </div>
          {visitor.signedIn && !visitor.orgName && (
            <p className="text-[15px] text-muted-foreground">
              {tAccount("businessSignedInHint", { email: visitor.email ?? "" })}
            </p>
          )}

          {/* #5 — social proof. Company names are placeholders until the
              client supplies real logos. */}
          <p className="mt-4 text-[15px] text-muted-foreground">
            {copy("socialProof", t("hero.socialProof"))}
          </p>
        </section>

        {/* #6 — how it works */}
        <section className="border-y border-border bg-white">
          <div className="mx-auto max-w-[1440px] px-4 py-16 md:px-[40px] xl:px-[60px]">
            <h2 className="mb-10 text-[28px] font-semibold text-foreground md:text-[36px]">
              {copy("howItWorksTitle", t("howItWorks.title"))}
            </h2>
            <div className="grid gap-6 md:grid-cols-3">
              {STEPS.map(({ Icon, key }) => (
                <div key={key} className="flex flex-col gap-3">
                  <div className="flex size-12 items-center justify-center rounded-[12px] bg-accent/20">
                    <Icon className="size-6 text-primary" />
                  </div>
                  <h3 className="text-[19px] font-medium text-foreground">
                    {t(`howItWorks.steps.${key}.title`)}
                  </h3>
                  <p className="text-[15px] font-light leading-relaxed text-[#666]">
                    {t(`howItWorks.steps.${key}.body`)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* #7 — the two models, which can run in parallel */}
        <section className="mx-auto max-w-[1440px] px-4 py-16 md:px-[40px] xl:px-[60px]">
          <h2 className="mb-3 text-[28px] font-semibold text-foreground md:text-[36px]">
            {copy("modelsTitle", t("models.title"))}
          </h2>
          <p className="mb-10 max-w-[56ch] text-[16px] font-light text-[#666]">
            {copy("modelsSubtitle", t("models.subtitle"))}
          </p>
          <div className="grid gap-6 md:grid-cols-2">
            {models.map((model) => (
              <div
                key={model.key}
                className="flex flex-col gap-4 rounded-[16px] border border-border bg-white p-6 shadow-sm"
              >
                <h3 className="text-[22px] font-medium text-foreground">{model.title}</h3>
                <p className="text-[15px] font-light leading-relaxed text-[#666]">{model.body}</p>
                <ul className="flex flex-col gap-2">
                  {model.points.map((point) => (
                    <li key={point} className="flex items-start gap-2 text-[15px] text-foreground">
                      <span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-accent" />
                      {point}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        {/* #8 — what the dashboard gives them */}
        <section className="border-y border-border bg-white">
          <div className="mx-auto grid max-w-[1440px] gap-6 px-4 py-16 md:grid-cols-3 md:px-[40px] xl:px-[60px]">
            {FEATURES.map(({ Icon, key }) => (
              <div key={key} className="flex flex-col gap-2">
                <Icon className="size-6 text-primary" />
                <h3 className="text-[18px] font-medium text-foreground">
                  {t(`features.${key}.title`)}
                </h3>
                <p className="text-[15px] font-light text-[#666]">{t(`features.${key}.body`)}</p>
              </div>
            ))}
          </div>
        </section>

        {/* #9 / #11 — package cards carry their choice into the wizard */}
        <section className="mx-auto max-w-[1440px] px-4 py-16 md:px-[40px] xl:px-[60px]">
          <h2 className="mb-3 text-[28px] font-semibold text-foreground md:text-[36px]">
            {copy("packagesTitle", t("packages.title"))}
          </h2>
          <p className="mb-10 max-w-[56ch] text-[16px] font-light text-[#666]">
            {copy("packagesSubtitle", t("packages.subtitle"))}
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {packages.map((pkg) => (
              <Link
                key={pkg.key}
                href={`/business/register?package=${pkg.key}`}
                className="group flex flex-col gap-2 rounded-[16px] border border-border bg-white p-5 transition-colors hover:border-primary"
              >
                <h3 className="text-[18px] font-medium text-foreground">{pkg.label}</h3>
                <p className="text-[14px] font-light leading-relaxed text-[#666]">{pkg.description}</p>
                <span className="mt-2 flex items-center gap-1 text-[14px] text-primary">
                  {copy("sendWithThis", t("packages.sendWithThis"))}
                  <ArrowLeft className="size-3.5 transition-transform group-hover:-translate-x-1 ltr:order-first" />
                </span>
              </Link>
            ))}
          </div>
        </section>

        {/* #13 */}
        <section className="border-t border-border bg-primary">
          <div className="mx-auto flex max-w-[1440px] flex-col items-start gap-5 px-4 py-16 md:px-[40px] xl:px-[60px]">
            <h2 className="max-w-[20ch] text-[28px] font-semibold text-white md:text-[36px]">
              {copy("finalCtaTitle", t("finalCta.title"))}
            </h2>
            <Link
              href="/business/register"
              className="flex h-[48px] items-center justify-center gap-2 rounded-[10px] bg-accent px-7 text-[16px] font-medium text-[#102424]"
            >
              {copy("ctaRegister", t("hero.ctaRegister"))}
              {/* The arrow sits on the visual LEFT in both languages. In Hebrew
                  that falls out of DOM order; in English `order-first` moves it
                  there without flipping the flex axis, which would drag the
                  whole group to the other edge. */}
              <ArrowLeft className="size-4 ltr:order-first" />
            </Link>
          </div>
        </section>
      </main>

      <PublicFooter />
    </>
  );
}
