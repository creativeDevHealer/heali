import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Star, Globe, MessageSquare, Wallet, ArrowRight, Edit, Trophy, Navigation, ShieldCheck, Sparkles } from "lucide-react";
import { PractitionerCard, type PractitionerCardData } from "@/components/shared/practitioner-card";
import { StartConversationButton } from "@/components/messaging/start-conversation-button";
import { FavoriteButton } from "./favorite-button";
import { firstNameOf, initialsOf } from "@/lib/utils/names";
import { generateWazeLink } from "@/lib/utils/calendar-link";
import { getTranslations } from "next-intl/server";
import { TrackOnMount } from "@/components/analytics/track-on-mount";
import { CARD_GRID_WITH_SIDEBAR, PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";
import { fetchPractitionerById, fetchPractitionerReviews, fetchSimilarPractitioners, fetchPractitionerCertificates, fetchPractitionerArticles, fetchPractitionerOfferings, fetchPackageSessionPrice } from "./actions";
import { ReviewsSection } from "./reviews-section";
import { ExternalRecommendationsGallery } from "./external-recommendations-gallery";
import { fetchApprovedExternalRecommendations } from "@/lib/external-recommendations/server";
import { BOOKING_PACKAGE_PARAM, bookingHref, carriedPackageId } from "@/lib/packages/book-with-package";
import { redeemHref } from "@/lib/packages/redeem-link";

interface PageProps {
  params: Promise<{ id: string }>;
  /**
   * `package` — a package the patient is redeeming, carried from the
   * discovery card (client notes 2026-10-04, part 3); the book button passes
   * it on. See lib/packages/book-with-package.ts.
   */
  searchParams?: Promise<{ [BOOKING_PACKAGE_PARAM]?: string | string[] }>;
}

/** Reviews rendered with the page; the rest load on "view all". */
const INITIAL_REVIEWS = 4;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const practitioner = await fetchPractitionerById(id);
  const t = await getTranslations("profile");
  if (!practitioner) return { title: t("notFound") };
  return {
    title: `${practitioner.name} — ${practitioner.domainNames.join(", ")} | Heali`,
    description:
      practitioner.bio?.slice(0, 160) ??
      t("metaDescription", {
        name: practitioner.name,
        domains: practitioner.domainNames.join(", "),
      }),
    openGraph: {
      title: `${practitioner.name} | Heali`,
      description: practitioner.bio?.slice(0, 160),
      images: practitioner.image ? [practitioner.image] : undefined,
    },
  };
}

export default async function PractitionerProfilePage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const carried = (await searchParams)?.[BOOKING_PACKAGE_PARAM];
  const redeemPackageId = carriedPackageId(typeof carried === "string" ? carried : null);
  const [practitioner, reviewsPage, certificates, articles, offerings, externalRecommendations] = await Promise.all([
    fetchPractitionerById(id),
    // The first few; "view all" loads the rest (ReviewsSection).
    fetchPractitionerReviews(id, { limit: INITIAL_REVIEWS }),
    fetchPractitionerCertificates(id),
    fetchPractitionerArticles(id),
    fetchPractitionerOfferings(id),
    // Client notes 2026-10-25 — approved screenshots only; [] before the migration.
    fetchApprovedExternalRecommendations(id),
  ]);

  if (!practitioner) {
    notFound();
  }

  // #42 — the package payout/price is a platform value, not per-therapist.
  const packageSessionPrice = await fetchPackageSessionPrice();

  const similar = await fetchSimilarPractitioners(id, practitioner.domainIds);

  const t = await getTranslations("profile");
  const tOptions = await getTranslations("bookingOptions");
  const tFix = await getTranslations("discoveryFix");
  const pricingLabel =
    practitioner.pricingModel === "per_hour" ? t("perHour") : t("perTreatment");

  return (
    <div className="min-h-screen bg-[#fafafa]">
      {/* GA — a profile view is the "view_item" of this marketplace. */}
      <TrackOnMount
        event="view_item"
        params={{ item_id: id, item_name: practitioner.name, item_category: "therapist" }}
      />
      <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
        {/* Back button — to the package's therapists when redeeming one */}
        <Link
          href={redeemPackageId ? redeemHref(redeemPackageId) : "/discovery"}
          className="inline-flex items-center gap-2 mb-6 text-[16px] text-muted-foreground hover:text-black transition-colors"
        >
          <div className="size-[36px] rounded-full border border-border flex items-center justify-center">
            <ArrowRight className="size-4 ltr:rotate-180" />
          </div>
          {t("back")}
        </Link>

        <div className="flex flex-col lg:flex-row gap-8">
          {/* Main content — right side in RTL */}
          <div className="flex-1 min-w-0">
            {/* Profile header */}
            <div className="flex flex-col sm:flex-row gap-6 items-start mb-10">
              {/* Photo */}
              <div className="relative w-[140px] h-[140px] sm:w-[181px] sm:h-[181px] rounded-[22px] overflow-hidden border-2 border-[#e5e5e5] shrink-0">
                {practitioner.image ? (
                  <Image
                    src={practitioner.image}
                    alt={practitioner.name}
                    fill
                    className="object-cover"
                  />
                ) : (
                  <div
                    aria-hidden
                    className="flex h-full w-full items-center justify-center bg-primary/10 text-[48px] font-semibold text-primary"
                  >
                    {initialsOf(practitioner.name)}
                  </div>
                )}
              </div>

              {/* Info */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-3 flex-wrap">
                  {/* #25 — first name only in the profile title */}
                  <h1 className="text-[24px] sm:text-[26px] font-medium text-black">
                    {firstNameOf(practitioner.name)}
                  </h1>
                  {/* #28 — admin-granted, sits next to the name */}
                  {practitioner.isRecommended && (
                    <div className="flex items-center gap-1 bg-[#e9deff] rounded-full px-3 py-1">
                      <Trophy className="size-3 text-[#7c4dff]" />
                      <span className="text-[12px] text-[#7c4dff] font-medium">{t("recommended")}</span>
                    </div>
                  )}
                  {/* Terms §11.1 — a spa venue, whose own terms apply */}
                  {practitioner.isSpa && (
                    <div className="flex items-center gap-1 bg-primary/10 rounded-full px-3 py-1">
                      <Sparkles className="size-3 text-primary" />
                      <span className="text-[12px] text-primary font-medium">{tOptions("spaBadge")}</span>
                    </div>
                  )}
                  {practitioner.isHighlyRated && (
                    <div className="flex items-center gap-1 bg-[#e9deff] rounded-full px-3 py-1">
                      <Trophy className="size-3 text-[#ad80ff]" />
                      <span className="text-[12px] text-[#ad80ff] font-medium">{t("highlyRated")}</span>
                    </div>
                  )}
                </div>

                {/* Rating */}
                <div className="flex items-center gap-1">
                  <Star className="size-[18px] fill-[#f5a623] text-[#f5a623]" />
                  <span className="text-[16px] text-[#666]">
                    {practitioner.rating} ({tFix("ratingsCount", { count: practitioner.reviews })})
                  </span>
                </div>

                {/* Info row */}
                <div className="flex flex-col sm:flex-row gap-3 sm:gap-6 text-[14px] text-[#575757]">
                  <div className="flex items-center gap-1.5">
                    <Globe className="size-4 text-primary" />
                    <span>{practitioner.city}</span>
                    {practitioner.city && (
                      <a
                        href={generateWazeLink(practitioner.navigationAddress || practitioner.city)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`${t("navigateTo")} ${practitioner.city} — Waze`}
                        className="inline-flex items-center gap-1 ms-2 rounded-full bg-[#33CCFF]/10 hover:bg-[#33CCFF]/20 px-2.5 py-1 text-[12px] font-medium text-[#0099CC] transition-colors"
                      >
                        <Navigation className="size-3" />
                        Waze
                      </a>
                    )}
                  </div>
                  {practitioner.languages.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <MessageSquare className="size-4 text-primary" />
                      <span>{t("languages")}: {practitioner.languages.join(", ")}</span>
                    </div>
                  )}
                  {practitioner.hasProtectedSpace && (
                    <div className="flex items-center gap-1.5">
                      <ShieldCheck className="size-4 text-primary" />
                      <span>{t("protectedSpace")}</span>
                    </div>
                  )}
                  {/* The entry price at a glance; every treatment type and its
                      price is listed in its own section below. */}
                  {(offerings.length > 0 || practitioner.price > 0) && (
                    <div className="flex items-center gap-1.5">
                      <Wallet className="size-4 text-primary" />
                      <span>
                        {offerings.length > 1
                          ? tFix("priceFrom", { price: Math.min(...offerings.map((o) => o.price)) })
                          : `${offerings[0]?.price ?? practitioner.price}₪`}{" "}
                        {pricingLabel}
                      </span>
                    </div>
                  )}
                </div>

                {/* Domain tags */}
                <div className="flex flex-wrap gap-2 mt-1">
                  {practitioner.domainNames.map((d) => (
                    <span
                      key={d}
                      className="px-3 py-1 rounded-full border border-[#d7d7d7] text-[12px] text-black"
                      style={{ backgroundImage: "linear-gradient(104deg, #ebecec 161%, white 99%)" }}
                    >
                      {d}
                    </span>
                  ))}
                  {practitioner.specialtyNames.map((s) => (
                    <span
                      key={s}
                      className="px-3 py-1 rounded-full border border-[#d7d7d7] text-[12px] text-black"
                      style={{ backgroundImage: "linear-gradient(112deg, #ebecec 161%, white 99%)" }}
                    >
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Treatments and prices — #29, client notes 2026-10-04 §8: every
                approved treatment type with its price and session length, not
                just the entry price. A therapist none of whose types is
                approved yet shows the profile price instead. */}
            {(offerings.length > 0 || practitioner.price > 0 || practitioner.packageModelEnabled) && (
            <section className="mb-10" aria-labelledby="treatments-prices">
              <h2 id="treatments-prices" className="text-[22px] sm:text-[26px] font-medium text-black mb-4">
                {tFix("treatmentsAndPrices")}
              </h2>
              <ul className="flex flex-col divide-y divide-border rounded-[12px] border border-border bg-white">
                {offerings.length > 0 ? (
                  offerings.map((o) => (
                    <li key={o.id} className="flex flex-col items-start justify-between gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                      <div className="min-w-0">
                        <p className="text-[16px] font-medium text-black">{o.treatmentType}</p>
                        <p className="text-[13px] text-muted-foreground">
                          {/* Terms §4 — the session length, before booking */}
                          {tOptions("minutesValue", { minutes: o.durationMinutes })}
                          {o.specialties.length > 0 && <> · {o.specialties.join(", ")}</>}
                        </p>
                      </div>
                      <p className="shrink-0 sm:whitespace-nowrap">
                        <span className="text-[20px] font-bold text-primary">{o.price}₪</span>
                        <span className="ms-1 text-[13px] text-muted-foreground">{pricingLabel}</span>
                      </p>
                    </li>
                  ))
                ) : practitioner.price > 0 && (
                  <li className="flex flex-col items-start justify-between gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                    <p className="text-[16px] font-medium text-black">
                      {practitioner.domainNames.join(", ") || t("price")}
                    </p>
                    <p className="shrink-0 sm:whitespace-nowrap">
                      <span className="text-[20px] font-bold text-primary">{practitioner.price}₪</span>
                      <span className="ms-1 text-[13px] text-muted-foreground">{pricingLabel}</span>
                    </p>
                  </li>
                )}
                {practitioner.packageModelEnabled && (
                  <li className="flex flex-col items-start justify-between gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                    <p className="text-[16px] font-medium text-black">{t("inPackage")}</p>
                    <p className="shrink-0 sm:whitespace-nowrap">
                      <span className="text-[20px] font-bold text-primary">{packageSessionPrice}₪</span>
                      <span className="ms-1 text-[13px] text-muted-foreground">{t("perTreatment")}</span>
                    </p>
                  </li>
                )}
              </ul>
            </section>
            )}

            {/* About me */}
            {practitioner.bio && (
              <section className="mb-10">
                <h2 className="text-[22px] sm:text-[26px] font-medium text-black mb-4">{t("aboutMe")}</h2>
                <p className="text-[16px] font-light text-[#9f9f9f] leading-relaxed whitespace-pre-line">
                  {practitioner.bio}
                </p>
              </section>
            )}

            {/* Terms §11.1 — the spa's own terms, which the patient accepts
                when booking */}
            {practitioner.isSpa && practitioner.spaTerms && (
              <section className="mb-10">
                <h2 className="text-[22px] sm:text-[26px] font-medium text-black mb-2">{tOptions("venueTermsTitle")}</h2>
                <p className="text-[14px] text-muted-foreground mb-3">{tOptions("venueTermsIntro")}</p>
                <p className="text-[15px] font-light text-[#575757] leading-relaxed whitespace-pre-line rounded-[8px] border border-border-input bg-white p-4">
                  {practitioner.spaTerms}
                </p>
              </section>
            )}

            {/* Certification */}
            {certificates.length > 0 && (
              <section className="mb-10">
                <h2 className="text-[22px] sm:text-[26px] font-medium text-black mb-4">{t("certification")}</h2>
                <div className="flex flex-col gap-2">
                  {certificates.map((cert, i) => (
                    <a
                      key={i}
                      href={cert.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 rounded-[8px] border border-border-input bg-white px-4 py-3 hover:bg-muted/5 transition-colors"
                    >
                      <Globe className="size-4 text-primary" />
                      <span className="text-[14px] text-primary underline">{cert.name}</span>
                    </a>
                  ))}
                </div>
              </section>
            )}

            {/* Practitioner articles */}
            {articles.length > 0 && (
              <section className="mb-10">
                <h2 className="text-[24px] sm:text-[30px] font-semibold text-black mb-6">{t("articles")}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {articles.map((article) => (
                    <Link key={article.id} href={`/articles/${article.slug}`} className="group">
                      <div className="rounded-[16px] border border-border bg-white overflow-hidden shadow-sm hover:shadow-md transition-shadow">
                        <div className="relative h-[140px] bg-muted/20 overflow-hidden">
                          {article.image ? (
                            <Image src={article.image} alt={article.title} fill className="object-cover group-hover:scale-105 transition-transform" />
                          ) : (
                            <div className="w-full h-full bg-gradient-to-br from-primary/20 to-accent/20" />
                          )}
                          <div className="absolute bottom-2 start-2 flex gap-1.5">
                            {article.category && (
                              <span className="text-[11px] px-2 py-0.5 rounded-full border border-[#9f9f9f]/40 bg-white/90 text-black">{article.category}</span>
                            )}
                            <span className="text-[11px] px-2 py-0.5 rounded-full border border-[#9f9f9f]/40 bg-white/90 text-black">{article.date}</span>
                          </div>
                        </div>
                        <div className="p-3">
                          <h3 className="text-[15px] font-medium text-black line-clamp-2">{article.title}</h3>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {/* Reviews — the first few with the page, the rest on "view all"
                (client notes 2026-10-04 §3) */}
            <ReviewsSection
              practitionerId={id}
              initialReviews={reviewsPage.reviews}
              total={reviewsPage.total}
            />

            {/* Client notes 2026-10-25 — screenshots of recommendations the
                therapist received elsewhere, admin-approved. Its own section
                with no stars: it never feeds the rating above. */}
            <ExternalRecommendationsGallery items={externalRecommendations} />

            {/* Similar practitioners */}
            {similar.length > 0 && (
              <section>
                <h2 className="text-[24px] sm:text-[30px] font-semibold text-black mb-6">
                  {t("similarPractitioners")}
                </h2>
                <div className={CARD_GRID_WITH_SIDEBAR}>
                  {similar.map((p) => (
                    <PractitionerCard key={p.id} practitioner={p as PractitionerCardData} />
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Sidebar — left side in RTL */}
          <aside className="w-full lg:w-[411px] shrink-0 order-first lg:order-last">
            <div className="sticky top-[100px] rounded-[8px] border border-[#e5e5e5] bg-white p-6">
              <div className="flex flex-col gap-3">
                {/* Book appointment */}
                <Link
                  href={bookingHref(id, redeemPackageId)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-accent px-3 py-2 text-center text-[16px] font-bold leading-tight text-black"
                >
                  <Edit className="size-4" />
                  {t("bookAppointment")}
                </Link>

                {/* Send message — opens or creates a conversation thread */}
                <StartConversationButton practitionerId={id} />

                {/* Save to favorites — PRD §8.2 */}
                <FavoriteButton practitionerId={id} />
              </div>

              {/* Info bullets */}
              <div className="mt-6 flex flex-col gap-3 text-[14px] text-[#9f9f9f]">
                <div className="flex items-start gap-2">
                  <span className="text-accent mt-0.5">✓</span>
                  <span>{t("trustVerified")}</span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="text-accent mt-0.5">✓</span>
                  <span>{t("trustAvailable")}</span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="text-accent mt-0.5">✓</span>
                  <span>{t("trustCancellation")}</span>
                </div>
                {practitioner.isSpa && (
                  <div className="flex items-start gap-2">
                    <span className="text-accent mt-0.5">✓</span>
                    <span>{tOptions("venueCancellationNote")}</span>
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
