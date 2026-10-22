import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ArrowLeft, CalendarX, Check, Coins, Hourglass, PiggyBank } from "lucide-react";
import { SiteHeader } from "@/components/shared/site-header";
import { PublicFooter } from "@/components/shared/public-footer";
import { PAGE_CONTAINER } from "@/components/shared/page-container";
import { MeetingRequestButton } from "@/components/business/landing/meeting-request-dialog";
import { DashboardPreview } from "@/components/business/landing/dashboard-preview";
import { BUSINESS_IMAGES } from "@/components/business/landing/images";
import { ORG_HOME } from "@/lib/business/membership";
import { minimumCreditAmount } from "@/lib/business/credits";
import { cn } from "@/lib/utils";
import { fetchBusinessRegistrationState } from "./actions";
import { fetchB2bSettings, localisedLandingCard, landingCopyResolver } from "@/lib/settings/b2b";
import type { Locale } from "@/i18n/request";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("business.landing");
  return { title: t("metaTitle"), description: t("metaDescription") };
}

/**
 * Heali for Business landing page — client notes 2026-10-19.
 *
 * The client set the target as Wellhub's business structure, Benepass's
 * management experience and Oura's aesthetics, in Heali's own language: warm
 * neutral surfaces, generous spacing, large photography, and the real
 * dashboard on show. Copy is the client's, section by section; every heading,
 * paragraph and button is still admin-overridable (#99).
 *
 * Its job is unchanged: get an HR decision-maker to open an account, or to ask
 * for a meeting first. The gift-package catalogue was taken off this page on
 * 2026-10-20 (the client wants the focus on the two plans, not a catalogue);
 * the packages still live in the gift wizard.
 */

/** Warm off-white behind alternating sections — Heali's neutral, not a token elsewhere. */
const WARM = "bg-[#F5F2ED]";

/**
 * The bullet lists under each plan card. Deliberately not admin-editable:
 * #99 covers the card copy, and these describe how the product actually
 * behaves — changing them without changing the product would be a lie.
 */
const MODEL_POINT_KEYS: Record<string, string[]> = {
  "one-time": ["selectEmployees", "scheduleAhead", "autoInvoice"],
  retainer: ["autoCharge", "pauseAnytime"],
};

/** Meridian's existing activity, as the client gave it on 2026-10-20. */
const TRUST_STATS = [
  { key: "therapists", value: "750+" },
  { key: "clients", value: "2,000+" },
] as const;

/** Example plan on the hero card: what the plans page shows for 48 people at ₪500. */
const HERO_PLAN = { members: 48, amount: 500 };

/**
 * Client notes 2026-10-20 §8 — the benefit terms, stated on the page. Each one
 * is how the product behaves (lib/credits/expiry.ts, lib/business/credits.ts),
 * so like the plan bullets they aren't admin-editable; only the heading is.
 */
const TERMS = [
  { key: "validity", Icon: Hourglass },
  { key: "accumulation", Icon: PiggyBank },
  { key: "cancellation", Icon: CalendarX },
  { key: "price", Icon: Coins },
] as const;

const BUILT_ITEMS = [
  "selfSignup",
  "distribution",
  "prepaid",
  "employeeChoice",
  "oneSystem",
  "digital",
] as const;

const PRIMARY_BUTTON =
  "inline-flex h-[52px] items-center justify-center gap-2 rounded-[10px] bg-primary px-7 text-[16px] font-medium text-white transition-colors hover:bg-primary/90";
const SECONDARY_BUTTON =
  "inline-flex h-[52px] items-center justify-center rounded-[10px] border border-primary/25 bg-white/70 px-7 text-[16px] font-medium text-primary transition-colors hover:border-primary hover:bg-white";

/**
 * The English headings stay English in Hebrew. `dir="auto"` sits on an inner
 * span, never the block: it keeps the full stop at the end of the sentence
 * while the block still aligns with the page's reading direction.
 */
function Eyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-center gap-2 text-[15px] font-medium text-primary", className)}>
      <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
      <span dir="auto">{children}</span>
    </p>
  );
}

/** Points to the reading end: left in Hebrew, right in English. */
function ForwardArrow({ className }: { className?: string }) {
  return <ArrowLeft className={cn("size-4 ltr:rotate-180", className)} aria-hidden />;
}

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
    image: BUSINESS_IMAGES.plans[card.key] ?? BUSINESS_IMAGES.plans.fallback,
    points: [
      ...(card.key === "retainer"
        ? [
            t("models.retainerMinimum", {
              amount: minimumCreditAmount(settings.minRetainerAmount, settings.creditPrice),
            }),
          ]
        : []),
      ...(MODEL_POINT_KEYS[card.key] ?? []).map((point) => t(`models.points.${point}`)),
    ],
  }));
  // Client notes 2026-10-04 — a signed-in visitor keeps their session and
  // their own header here, registers the organisation with the account they
  // already have, and an existing org member goes straight to its dashboard.
  const visitor = await fetchBusinessRegistrationState();
  const tAccount = await getTranslations("accountFix");
  const tRegister = await getTranslations("business.register");
  const tRetainer = await getTranslations("business.retainer");
  const formatShekels = (value: number) =>
    `₪${new Intl.NumberFormat(locale === "en" ? "en-GB" : "he-IL").format(value)}`;

  const registerLabel = copy("ctaRegister", t("hero.ctaRegister"));
  const meetingLabel = copy("ctaMeeting", t("hero.ctaMeeting"));
  // Already runs an organisation — its dashboard, not sign-up.
  const primaryCta = visitor.orgName
    ? { href: ORG_HOME, label: tRegister("toDashboard") }
    : { href: "/business/register", label: registerLabel };

  return (
    <>
      <SiteHeader />

      <main className="overflow-x-clip bg-background">
        {/* ── Hero ─────────────────────────────────────────────────────── */}
        <section className={WARM}>
          <div
            className={cn(
              PAGE_CONTAINER,
              "grid items-center gap-10 py-12 md:py-20 lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:py-24"
            )}
          >
            {/* First in DOM → the reading-start side in Hebrew. */}
            <div className="flex flex-col items-start gap-6">
              <Eyebrow>{copy("heroEyebrow", t("hero.eyebrow"))}</Eyebrow>
              <h1 className="max-w-[15ch] text-[38px] font-medium leading-[1.08] tracking-tight text-foreground md:text-[58px] xl:text-[64px]">
                {copy("heroTitle", t("hero.title"))}
              </h1>
              <p className="max-w-[46ch] text-[18px] font-light leading-relaxed text-[#3d3d3d] md:text-[20px]">
                {copy("heroLead", t("hero.lead"))}
              </p>
              <p className="max-w-[46ch] text-[16px] font-light leading-relaxed text-[#666] md:text-[17px]">
                {copy("heroBody", t("hero.body"))}
              </p>

              <div className="flex w-full flex-col gap-3 pt-2 sm:w-auto sm:flex-row sm:flex-wrap">
                <Link href={primaryCta.href} className={PRIMARY_BUTTON}>
                  {primaryCta.label}
                  <ForwardArrow />
                </Link>
                <MeetingRequestButton label={meetingLabel} source="hero" className={SECONDARY_BUTTON} />
              </div>

              {/* Org login is for visitors; someone signed in is already in. */}
              {!visitor.signedIn && (
                <p className="text-[15px] text-[#666]">
                  {t("hero.loginPrompt")}{" "}
                  <Link href="/business/login" className="font-medium text-primary underline-offset-4 hover:underline">
                    {t("hero.ctaLogin")}
                  </Link>
                </p>
              )}
              {visitor.signedIn && !visitor.orgName && (
                <p className="text-[15px] text-muted-foreground">
                  {tAccount("businessSignedInHint", { email: visitor.email ?? "" })}
                </p>
              )}
            </div>

            <div className="relative">
              <div className="relative aspect-[4/3] overflow-hidden rounded-[28px] sm:aspect-[16/11] lg:aspect-[4/5]">
                <Image
                  src={BUSINESS_IMAGES.hero}
                  alt={t("hero.imageAlt")}
                  fill
                  priority
                  sizes="(min-width: 1024px) 45vw, 100vw"
                  className="object-cover"
                />
              </div>
              {/* A taste of the product over the photo: a Monthly plan with the
                  fields the plans page really shows (client notes 2026-10-20:
                  nothing the system can't do). The figures are an example. */}
              <div
                aria-hidden
                className="absolute -bottom-6 end-4 w-[250px] rounded-[18px] bg-white/95 p-4 shadow-[0_20px_50px_-20px_rgba(16,36,36,0.45)] backdrop-blur sm:end-8 md:w-[280px] lg:end-auto lg:-start-10 lg:bottom-12"
              >
                <div className="flex items-center justify-between gap-2">
                  <span dir="auto" className="text-[15px] font-medium text-foreground">
                    {t("hero.card.title")}
                  </span>
                  <span className="rounded-full bg-accent/30 px-2 py-0.5 text-[12px] text-primary">
                    {tRetainer("status.active")}
                  </span>
                </div>
                <p className="mt-2 text-[13px] text-[#666]">
                  {t("hero.card.members", { count: HERO_PLAN.members })}
                </p>
                <p className="text-[13px] text-[#666]">{t("hero.card.amount", { amount: HERO_PLAN.amount })}</p>
                <div className="mt-3 flex items-baseline justify-between gap-2 border-t border-border pt-3">
                  <span className="text-[13px] text-[#666]">{tRetainer("monthlyCost")}</span>
                  <span className="text-[17px] font-semibold tabular-nums text-primary">
                    {formatShekels(HERO_PLAN.members * HERO_PLAN.amount)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Trust — client notes 2026-10-20: Heali builds on Meridian ── */}
        <section className="border-b border-border bg-white">
          <div
            className={cn(
              PAGE_CONTAINER,
              "grid gap-10 py-16 md:py-20 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-16"
            )}
          >
            <div className="flex flex-col items-start gap-4">
              <h2 className="max-w-[18ch] text-[30px] font-medium leading-[1.15] tracking-tight text-foreground md:text-[40px]">
                {copy("trustTitle", t("trust.title"))}
              </h2>
              <p className="max-w-[46ch] text-[17px] font-light leading-relaxed text-[#555]">
                {copy("trustBody", t("trust.body"))}
              </p>
            </div>

            <div className="flex flex-col gap-4">
              <dl className="grid gap-4 sm:grid-cols-3">
                {TRUST_STATS.map(({ key, value }) => (
                  <div key={key} className={cn("flex flex-col gap-1 rounded-[20px] p-6", WARM)}>
                    <dt className="order-last text-[15px] text-[#555]">{t(`trust.stats.${key}`)}</dt>
                    <dd dir="ltr" className="text-start text-[40px] font-medium leading-none tracking-tight text-primary rtl:text-right md:text-[48px]">
                      {value}
                    </dd>
                  </div>
                ))}
                <div className={cn("flex flex-col gap-2 rounded-[20px] p-6", WARM)}>
                  <dt className="text-[17px] font-medium text-foreground">{t("trust.range.title")}</dt>
                  <dd className="text-[14px] leading-relaxed text-[#555]">{t("trust.range.body")}</dd>
                </div>
              </dl>
              <p className="text-[13px] text-[#777]">{t("trust.note")}</p>
            </div>
          </div>
        </section>

        {/* ── One platform. Endless possibilities. ────────────────────── */}
        <section className="bg-white">
          <div className={cn(PAGE_CONTAINER, "flex flex-col gap-10 py-16 md:py-24")}>
            <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr] lg:items-end lg:gap-16">
              <div className="flex flex-col items-start gap-4">
                <Eyebrow>{copy("platformEyebrow", t("platform.eyebrow"))}</Eyebrow>
                <h2 className="max-w-[22ch] text-[30px] font-medium leading-[1.15] tracking-tight text-foreground md:text-[44px]">
                  {copy("platformTitle", t("platform.title"))}
                </h2>
              </div>
              <p className="max-w-[48ch] text-[17px] font-light leading-relaxed text-[#555] md:text-[19px]">
                {copy("platformBody", t("platform.body"))}
              </p>
            </div>

            <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-6">
              {BUSINESS_IMAGES.tiles.map((tile) => (
                <li key={tile.key} className="relative aspect-[3/4] overflow-hidden rounded-[20px]">
                  <Image
                    src={tile.src}
                    alt=""
                    fill
                    sizes="(min-width: 1024px) 16vw, (min-width: 768px) 32vw, 48vw"
                    className="object-cover transition-transform duration-700 hover:scale-105"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent p-4 pt-12">
                    <span className="text-[15px] font-medium text-white md:text-[16px]">
                      {t(`platform.tiles.${tile.key}`)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── Two ways to care ─────────────────────────────────────────── */}
        <section className={WARM}>
          <div className={cn(PAGE_CONTAINER, "flex flex-col gap-10 py-16 md:py-24")}>
            <div className="flex flex-col items-start gap-3">
              <h2 className="text-[32px] font-medium leading-tight tracking-tight text-foreground md:text-[48px]">
                <span dir="auto">{copy("modelsTitle", t("models.title"))}</span>
              </h2>
              <p className="max-w-[56ch] text-[17px] font-light text-[#555]">
                {copy("modelsSubtitle", t("models.subtitle"))}
              </p>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              {models.map((model) => (
                <article
                  key={model.key}
                  className="flex flex-col overflow-hidden rounded-[24px] bg-white shadow-[0_1px_0_rgba(0,0,0,0.04)]"
                >
                  <div className="relative aspect-[16/8] overflow-hidden">
                    <Image
                      src={model.image}
                      alt=""
                      fill
                      sizes="(min-width: 1024px) 45vw, 100vw"
                      className="object-cover"
                    />
                  </div>
                  <div className="flex flex-1 flex-col gap-4 p-6 md:p-8">
                    <h3 className="text-[16px] font-medium uppercase tracking-wide text-primary">
                      <span dir="auto">{model.title}</span>
                    </h3>
                    {model.tagline && (
                      <p className="text-[24px] font-medium leading-snug text-foreground md:text-[28px]">
                        {model.tagline}
                      </p>
                    )}
                    <p className="text-[16px] font-light leading-relaxed text-[#555]">{model.body}</p>
                    {model.points.length > 0 && (
                      <ul className="flex flex-col gap-2.5 border-t border-border pt-4">
                        {model.points.map((point) => (
                          <li key={point} className="flex items-start gap-2.5 text-[15px] text-foreground">
                            <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                            {point}
                          </li>
                        ))}
                      </ul>
                    )}
                    <Link
                      href={primaryCta.href}
                      className="mt-auto inline-flex items-center gap-2 self-start pt-2 text-[15px] font-medium text-primary hover:underline"
                    >
                      {primaryCta.label}
                      <ForwardArrow />
                    </Link>
                  </div>
                </article>
              ))}
            </div>

            {/* Client notes 2026-10-20 §8 — benefit terms */}
            <div className="flex flex-col gap-6 rounded-[24px] bg-white p-6 md:p-8">
              <h3 className="text-[22px] font-medium text-foreground md:text-[26px]">
                {copy("termsTitle", t("terms.title"))}
              </h3>
              <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
                {TERMS.map(({ key, Icon }) => (
                  <li key={key} className="flex flex-col items-start gap-3">
                    <span className="flex size-10 items-center justify-center rounded-full bg-accent/30">
                      <Icon className="size-5 text-primary" aria-hidden />
                    </span>
                    <p className="text-[15px] leading-relaxed text-foreground">
                      {t(`terms.items.${key}`, { price: settings.creditPrice })}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* ── Built for people. Designed for organizations. ───────────── */}
        <section className="bg-white">
          <div
            className={cn(
              PAGE_CONTAINER,
              "grid items-center gap-12 py-16 md:py-24 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16"
            )}
          >
            <div className="flex flex-col items-start gap-8">
              <h2 className="max-w-[16ch] text-[32px] font-medium leading-[1.12] tracking-tight text-foreground md:text-[46px]">
                <span dir="auto">{copy("builtTitle", t("built.title"))}</span>
              </h2>
              <ul className="flex w-full flex-col">
                {BUILT_ITEMS.map((item) => (
                  <li
                    key={item}
                    className="flex items-center gap-3 border-b border-border py-3.5 text-[16px] text-foreground last:border-0 md:text-[17px]"
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent/30">
                      <Check className="size-4 text-primary" aria-hidden />
                    </span>
                    {t(`built.items.${item}`)}
                  </li>
                ))}
              </ul>
            </div>

            <figure className={cn("rounded-[28px] p-3 sm:p-6 md:p-10", WARM)}>
              <DashboardPreview />
              <figcaption className="mt-4 text-center text-[13px] text-[#777]">
                {t("built.previewLabel")}
              </figcaption>
            </figure>
          </div>
        </section>

        {/* ── Final CTA ───────────────────────────────────────────────── */}
        <section className="bg-white">
          <div className={cn(PAGE_CONTAINER, "py-16 md:py-24")}>
            <div className="relative overflow-hidden rounded-[32px] bg-primary px-6 py-14 md:px-16 md:py-20">
              {/* Soft accent light — decoration only. */}
              <div
                aria-hidden
                className="pointer-events-none absolute -top-32 end-[-10%] size-[420px] rounded-full bg-accent/20 blur-3xl"
              />
              <div className="relative flex flex-col items-start gap-5">
                <h2 className="max-w-[18ch] text-[32px] font-medium leading-[1.12] tracking-tight text-white md:text-[52px]">
                  {copy("finalCtaTitle", t("finalCta.title"))}
                </h2>
                <p className="max-w-[44ch] text-[17px] font-light text-white/80 md:text-[20px]">
                  {copy("finalCtaBody", t("finalCta.body"))}
                </p>
                <div className="flex w-full flex-col gap-3 pt-3 sm:w-auto sm:flex-row sm:flex-wrap">
                  <Link
                    href={primaryCta.href}
                    className="inline-flex h-[52px] items-center justify-center gap-2 rounded-[10px] bg-accent px-7 text-[16px] font-medium text-[#102424] transition-opacity hover:opacity-90"
                  >
                    {visitor.orgName ? primaryCta.label : copy("finalCtaButton", t("finalCta.cta"))}
                    <ForwardArrow />
                  </Link>
                  <MeetingRequestButton
                    label={meetingLabel}
                    source="final_cta"
                    className="inline-flex h-[52px] items-center justify-center rounded-[10px] border border-white/30 px-7 text-[16px] font-medium text-white transition-colors hover:border-white hover:bg-white/10"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </>
  );
}
