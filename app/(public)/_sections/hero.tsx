"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { fetchSearchSuggestions, type SearchSuggestion } from "@/lib/search/actions";
import type { SiteCopy, SiteCopyKey } from "@/lib/settings/site-copy-slots";
import { useLocale, useTranslations } from "next-intl";
import { trackEvent } from "@/lib/analytics/events";
import { PAGE_CONTAINER } from "@/components/shared/page-container";

const HERO_VIDEOS = ["/videos/hero-1.mp4", "/videos/hero-2.mp4", "/videos/hero-3.mp4"];

/**
 * The popular-search chips. `query` is free text matched against treatment-type
 * names on /discovery (substring, Hebrew or English), so it stays Hebrew
 * whatever the reader's language; only the chip's label follows the UI. Each
 * query is a stem of a real type name — "פסיכולוגיה" matched nothing, because
 * the type on the platform is "פסיכותרפיה".
 */
const POPULAR_SEARCHES = [
  { key: "psychology", query: "פסיכותרפיה" },
  { key: "yoga", query: "יוגה" },
  { key: "meditation", query: "מדיטציה" },
  { key: "acupuncture", query: "דיקור" },
] as const;

/**
 * @param copy — admin overrides for the texts (/admin/site-content); anything
 *   absent falls back to the message files.
 */
export function Hero({ copy }: { copy?: SiteCopy } = {}) {
  const router = useRouter();
  // #4 — real search state feeding /discovery
  const [query, setQuery] = useState("");
  const [suggestOpen, setSuggestOpen] = useState(false);

  // Treatment types, specialties and therapist names (P4). This banner now
  // also heads the signed-in home, whose old search offered all three, so it
  // offers all three too.
  const trimmedQuery = query.trim();
  const { data: suggestionResults = [] } = useQuery({
    queryKey: ["search-suggestions", trimmedQuery],
    queryFn: () => fetchSearchSuggestions(trimmedQuery),
    // Two characters is where suggestions stop being noise.
    enabled: trimmedQuery.length >= 2,
  });
  const suggestions = suggestionResults.slice(0, 8);

  const submitSearch = (value: string) => {
    const q = value.trim();
    setSuggestOpen(false);
    if (q) trackEvent("search", { search_term: q });
    router.push(q ? `/discovery?search=${encodeURIComponent(q)}` : "/discovery");
  };

  // A picked suggestion is exact, so it filters by id — or, for a therapist,
  // opens their profile.
  const openSuggestion = (suggestion: SearchSuggestion) => {
    setSuggestOpen(false);
    trackEvent("select_content", { content_type: suggestion.kind, item_id: suggestion.id });
    const id = encodeURIComponent(suggestion.id);
    if (suggestion.kind === "domain") router.push(`/discovery?domainId=${id}`);
    else if (suggestion.kind === "specialty") router.push(`/discovery?specialtyId=${id}`);
    else router.push(`/practitioners/${id}`);
  };

  const [termIndex, setTermIndex] = useState(0);
  const [fade, setFade] = useState(true);
  const [videoIndex, setVideoIndex] = useState(0);
  const [videoFade, setVideoFade] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);
  const t = useTranslations("landing");
  const tSearch = useTranslations("search");
  const text = (key: SiteCopyKey) => copy?.[key] || t(key);
  // P3/T1 — the hero pins to the reading-start edge, so the frosted overlay
  // behind it has to sweep the opposite way in English.
  const isRtl = useLocale() !== "en";

  // Rotating placeholder examples. Pure display — nothing searches for these,
  // so unlike the chips below they translate outright.
  const searchTerms = useMemo(
    () => [1, 2, 3, 4, 5, 6].map((n) => t(`searchExample${n}`)),
    [t]
  );

  // Search term rotation
  useEffect(() => {
    const interval = setInterval(() => {
      setFade(false);
      setTimeout(() => {
        setTermIndex((prev) => (prev + 1) % searchTerms.length);
        setFade(true);
      }, 300);
    }, 2500);
    return () => clearInterval(interval);
  }, []);

  // Video rotation — switch when current video ends
  const handleVideoEnd = useCallback(() => {
    setVideoFade(false);
    setTimeout(() => {
      setVideoIndex((prev) => (prev + 1) % HERO_VIDEOS.length);
      setVideoFade(true);
    }, 500);
  }, []);

  // Load new video source when index changes
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.load();
      videoRef.current.play().catch(() => {});
    }
  }, [videoIndex]);

  return (
    <div className={PAGE_CONTAINER}>
      {/* Client notes 2026-10-04 §5 — the banner keeps a fixed shape, so the
          video shows the same framing on every screen of a size class. A fixed
          height used to give a different crop on every screen width (2.1:1 on
          a laptop, almost 3:1 on a wide monitor). Desktop is 2:1 — the clips
          are ~1.9:1, so almost the whole frame shows, and it stays compact (at
          880px tall the hero hid every treatment below the fold). The smaller
          classes are taller only because the headline and search must fit. */}
      <section className="relative aspect-[4/5] sm:aspect-[4/3] lg:aspect-video xl:aspect-[2/1] w-full overflow-hidden rounded-[20px]">
        {/* Background video — rotates between clips */}
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          onEnded={handleVideoEnd}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${videoFade ? "opacity-100" : "opacity-0"}`}
          poster="/images/hero-bg.jpg"
        >
          <source src={HERO_VIDEOS[videoIndex]} type="video/mp4" />
        </video>

        {/* Fallback static image */}
        <Image
          src="/images/hero-bg.jpg"
          alt=""
          fill
          priority
          className="object-cover object-center"
          style={{ zIndex: -1 }}
        />

        {/* Frosted overlay — full width on mobile */}
        <div
          className="absolute start-0 top-0 h-full w-full md:w-[702px] pointer-events-none"
          style={{
            background: `linear-gradient(to ${isRtl ? "left" : "right"}, rgba(4,7,4,0.25) 0%, rgba(3,6,4,0.18) 24%, rgba(0,0,0,0) 100%)`,
            backdropFilter: "blur(20px)",
            WebkitBackdropFilter: "blur(2px)",
            maskImage: `linear-gradient(to ${isRtl ? "left" : "right"}, black 70%, transparent 100%)`,
            WebkitMaskImage: `linear-gradient(to ${isRtl ? "left" : "right"}, black 70%, transparent 100%)`,
          }}
        />

        {/* Content block — right side, vertically centered */}
        <div className="absolute inset-0 flex items-center">
          <div className="relative w-full h-full">
            <div className="absolute start-4 end-4 md:start-[60px] md:end-auto top-1/2 -translate-y-1/2 flex flex-col gap-5 md:gap-7 items-start md:w-[631px]">

              {/* Main headline */}
              <div className="flex flex-col gap-3 md:gap-[14px] items-start w-full md:w-[599px]">
                <h1 className="text-[32px] md:text-[44px] lg:text-[54px] leading-none text-white text-start">
                  <span className="font-light block">{text("heroLine1")}</span>
                  <span className="font-light block">{text("heroLine2")}</span>
                  <span className="font-bold block">{text("heroLine3")}</span>
                </h1>
                <p className="text-[16px] md:text-[20px] font-light text-[#f3f3f3] text-start w-full">
                  {text("heroSubtitle")}
                </p>
              </div>

              {/* Search — glassmorphism container */}
              <div className="w-full flex flex-col gap-3 items-start">
                <p className="w-full text-[16px] md:text-[18px] text-[#f3f3f3] text-start">
                  {text("heroPrompt")}
                </p>
                <div className="w-full bg-[rgba(255,255,255,0.31)] border border-[rgba(255,255,255,0.33)] rounded-[16px] shadow-[0px_21px_44.6px_-10px_rgba(0,0,0,0.08)] p-3 md:p-4 flex items-center">
                  {/* Client notes 2026-10-04 §1 — a real search form: Enter, the
                      phone keyboard's "search" key and the button all submit
                      it. The bar used to clip its own suggestions
                      (overflow-hidden), so the autocomplete never showed. */}
                  <form
                    role="search"
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitSearch(query);
                    }}
                    className="w-full h-[50px] md:h-[62px] bg-white border border-[#a7d6b4] rounded-[16px] flex items-center justify-between px-[10px]"
                  >
                    {/* #4 — a real input. It used to be an animated <span>, so
                        the bar couldn't be typed in at all; clicking anywhere
                        just bounced you to /discovery unfiltered. The rotating
                        terms now serve as the placeholder while it's empty. */}
                    <div className="relative flex-1 h-full flex items-center px-2 md:px-4">
                      <input
                        type="search"
                        enterKeyHint="search"
                        value={query}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setSuggestOpen(true);
                        }}
                        onFocus={() => setSuggestOpen(true)}
                        // Suggestions are picked on mouseDown, before this fires.
                        onBlur={() => setSuggestOpen(false)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setSuggestOpen(false);
                        }}
                        aria-label={t("heroSearchAriaLabel")}
                        className="w-full bg-transparent text-[14px] md:text-[16px] text-black outline-none placeholder:text-transparent"
                      />
                      {query === "" && (
                        <span
                          aria-hidden
                          className={`pointer-events-none absolute inset-y-0 start-2 md:start-4 flex items-center text-[14px] md:text-[16px] text-[#b0b0b0] transition-opacity duration-300 ${
                            fade ? "opacity-100" : "opacity-0"
                          }`}
                        >
                          {searchTerms[termIndex]}
                        </span>
                      )}

                      {/* Autocomplete over treatment domains */}
                      {suggestOpen && suggestions.length > 0 && (
                        <ul className="absolute top-full inset-x-0 z-30 mt-2 max-h-[240px] overflow-auto rounded-[12px] border border-border-input bg-white py-1 shadow-xl">
                          {suggestions.map((suggestion) => (
                            <li key={`${suggestion.kind}-${suggestion.id}`}>
                              <button
                                type="button"
                                className="flex w-full items-center justify-between gap-3 px-4 py-2 text-start text-[15px] text-black transition-colors hover:bg-muted"
                                onMouseDown={(e) => {
                                  // mouseDown so the click lands before blur
                                  e.preventDefault();
                                  openSuggestion(suggestion);
                                }}
                              >
                                <span className="min-w-0 truncate">{suggestion.label}</span>
                                <span className="shrink-0 text-[13px] text-muted-foreground">
                                  {suggestion.kind === "practitioner"
                                    ? tSearch("kindPractitioner")
                                    : suggestion.kind === "domain"
                                      ? tSearch("kindDomain")
                                      : tSearch("kindSpecialty")}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <button
                      type="submit"
                      aria-label={t("findMeTreatment")}
                      className="h-[36px] md:h-[42px] w-auto md:w-[191px] flex items-center justify-center gap-[6px] md:gap-[10px] rounded-[8px] shrink-0 border border-[#d2ffe5] px-3 md:px-0"
                      style={{
                        background:
                          "radial-gradient(ellipse 120% 300% at 50% -80%, #abffbf 0%, #7deaa1 7%, #4ed584 14%, #54fdae 35%, #51ff97 50%, #7de4a8 70%, #b8ffbb 86%, #deffeb 100%)",
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/images/hero-magicpen.svg"
                        alt=""
                        width={20}
                        height={20}
                        className="shrink-0"
                      />
                      <span className="text-[14px] md:text-[16px] font-normal text-black whitespace-nowrap hidden sm:inline">
                        {t("findMeTreatment")}
                      </span>
                    </button>
                  </form>
                </div>
              </div>

              {/* Popular searches — hidden on small mobile */}
              <div className="hidden sm:flex flex-col gap-[18px] items-start w-full">
                <p className="text-[14px] md:text-[16px] text-[#f3f3f3] text-start w-full">
                  {t("popularSearches")}
                </p>
                <div className="flex flex-wrap gap-2 md:gap-[14px] items-center w-full">
                  {POPULAR_SEARCHES.map((cat) => (
                    <Link
                      key={cat.key}
                      href={`/discovery?search=${encodeURIComponent(cat.query)}`}
                      className="h-[36px] md:h-[40px] px-3 md:px-4 flex items-center gap-[10px] backdrop-blur-[3px] bg-[rgba(0,0,0,0.35)] border border-[#f3f3f3] rounded-ss-[16px] rounded-se-[16px] rounded-ee-[16px] whitespace-nowrap transition-colors hover:bg-[rgba(0,0,0,0.5)]"
                    >
                      <span className="text-[14px] md:text-[18px] text-[#f3f3f3]">
                        {t(`popular.${cat.key}`)}
                      </span>
                      <svg width="11" height="11" viewBox="0 0 11 11" fill="none" className="shrink-0 ltr:rotate-180">
                        <path d="M6.5 1L1 5.5L6.5 10" stroke="#f3f3f3" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                    </Link>
                  ))}
                </div>
              </div>

            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
