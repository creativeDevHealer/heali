import { useTranslations } from "next-intl";
import { ExternalLink, Quote, Star } from "lucide-react";
import type { GooglePlaceReviews } from "@/lib/maps/google-reviews";
import type { PublishedTestimonial } from "./testimonials-data";
import { PAGE_CONTAINER, SECTION_Y } from "@/components/shared/page-container";

/**
 * Section 6.8 — what people say about Heali.
 *
 * The client asked to hide the placeholder video testimonials until real
 * content existed (2026-09-17), and then for real Google reviews shown "so it
 * is clear they are from Google" (QA 2026-09-28 §5), plus testimonials asked of
 * patients after a treatment (client notes 2026-09-28 §3). Both are real, but
 * they are different kinds of evidence, so they are shown as two labelled
 * groups rather than mixed: Google's with Google's branding, attribution and a
 * link to each review on Google; Heali's own marked as coming from patients,
 * published with their consent.
 *
 * Each group appears only when it has something in it, and the section as a
 * whole renders nothing when neither does — so until the Places key and
 * GOOGLE_PLACE_ID are set, or an admin approves a testimonial, the homepage
 * looks exactly as it did.
 */
export function Testimonials({
  google,
  testimonials,
}: {
  google: GooglePlaceReviews | null;
  testimonials: PublishedTestimonial[];
}) {
  const t = useTranslations("landing");
  const tPlus = useTranslations("sitePlus.testimonials");
  const googleReviews = google?.reviews ?? [];

  if (googleReviews.length === 0 && testimonials.length === 0) return null;

  return (
    <section className={`${PAGE_CONTAINER} ${SECTION_Y}`}>
      <div className="mb-8">
        <h2 className="text-[24px] md:text-[30px] font-semibold text-foreground text-center">
          {t("testimonialsTitle")}
        </h2>
        <p className="mt-2 text-[14px] md:text-[16px] font-light text-muted-foreground text-center">
          {t("testimonialsSubtitle")}
        </p>
      </div>

      <div className="mx-auto flex max-w-[1200px] flex-col gap-10">
        {google && googleReviews.length > 0 && (
          <div className="flex flex-col gap-4">
            {/* Google attribution: the logo, the overall rating and a way to
                every review on Google Maps. */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <GoogleLogo className="size-7 shrink-0" />
                <div className="flex flex-col">
                  <h3 className="text-[16px] font-semibold text-foreground">{tPlus("googleTitle")}</h3>
                  {google.rating !== null && (
                    <div className="flex items-center gap-2 text-[14px] text-foreground">
                      <span className="font-semibold tabular-nums">{google.rating.toFixed(1)}</span>
                      <Stars rating={google.rating} label={tPlus("ratingLabel", { rating: google.rating.toFixed(1) })} />
                      <span className="text-muted-foreground">
                        {tPlus("googleCount", { count: google.totalRatings })}
                      </span>
                    </div>
                  )}
                </div>
              </div>
              {google.placeUri && (
                <a
                  href={google.placeUri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 text-[14px] font-medium text-primary underline underline-offset-2"
                >
                  {tPlus("googleSeeAll")}
                  <ExternalLink className="size-4" aria-hidden />
                  <span className="sr-only">{tPlus("opensInNewTab")}</span>
                </a>
              )}
            </div>

            <ul className="flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory md:grid md:grid-cols-2 md:overflow-visible xl:grid-cols-3">
              {googleReviews.map((review) => (
                <li
                  key={review.id}
                  className="flex w-[280px] shrink-0 snap-center flex-col gap-3 rounded-[16px] border border-border bg-white p-5 md:w-auto"
                >
                  <div className="flex items-center gap-3">
                    {review.authorPhotoUri ? (
                      // Google-hosted avatar; no referrer, as Google's photo
                      // URLs sometimes refuse cross-site referrers.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={review.authorPhotoUri}
                        alt=""
                        width={40}
                        height={40}
                        referrerPolicy="no-referrer"
                        className="size-10 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[16px] font-semibold text-primary">
                        {review.authorName.charAt(0)}
                      </span>
                    )}
                    <div className="flex min-w-0 flex-col">
                      {review.authorUri ? (
                        <a
                          href={review.authorUri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate text-[15px] font-medium text-foreground hover:underline"
                        >
                          {review.authorName}
                        </a>
                      ) : (
                        <span className="truncate text-[15px] font-medium text-foreground">{review.authorName}</span>
                      )}
                      {review.relativeTime && (
                        <span className="text-[13px] text-muted-foreground">{review.relativeTime}</span>
                      )}
                    </div>
                  </div>

                  <Stars rating={review.rating} label={tPlus("ratingLabel", { rating: review.rating })} />

                  {/* The reviewer's own words, in their own language and direction. */}
                  <p
                    lang={review.languageCode ?? undefined}
                    dir="auto"
                    className="line-clamp-6 whitespace-pre-line text-[14px] leading-6 text-foreground"
                  >
                    {review.text}
                  </p>

                  <div className="mt-auto flex items-center gap-1.5 pt-1 text-[12px] text-muted-foreground">
                    <GoogleLogo className="size-4 shrink-0" />
                    {review.reviewUri ? (
                      <a
                        href={review.reviewUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-2 hover:text-foreground"
                      >
                        {tPlus("postedOnGoogle")}
                        <span className="sr-only"> {tPlus("opensInNewTab")}</span>
                      </a>
                    ) : (
                      <span>{tPlus("postedOnGoogle")}</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {testimonials.length > 0 && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col">
              <h3 className="text-[16px] font-semibold text-foreground">{tPlus("patientsTitle")}</h3>
              <p className="text-[13px] text-muted-foreground">{tPlus("patientsNote")}</p>
            </div>
            <ul className="flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory md:grid md:grid-cols-2 md:overflow-visible xl:grid-cols-3">
              {testimonials.map((item) => (
                <li
                  key={item.id}
                  className="flex w-[280px] shrink-0 snap-center flex-col gap-3 rounded-[16px] bg-[#f4f7f7] p-5 md:w-auto"
                >
                  <Quote className="size-6 text-primary" aria-hidden />
                  <p lang={item.locale} dir="auto" className="whitespace-pre-line text-[15px] leading-7 text-foreground">
                    {item.body}
                  </p>
                  <p className="mt-auto text-[14px] font-medium text-foreground">
                    {tPlus("patientSignature", { name: item.displayName })}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

function Stars({ rating, label }: { rating: number; label: string }) {
  const rounded = Math.round(rating);
  return (
    <span role="img" aria-label={label} className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((s) => (
        <Star
          key={s}
          aria-hidden
          className={`size-4 ${s <= rounded ? "fill-[#fbbc04] text-[#fbbc04]" : "fill-gray-200 text-gray-200"}`}
        />
      ))}
    </span>
  );
}

/** Google's "G" mark, next to text that names Google — so hidden from screen readers. */
function GoogleLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <path
        fill="#FFC107"
        d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"
      />
      <path
        fill="#FF3D00"
        d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0124 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 01-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"
      />
    </svg>
  );
}
