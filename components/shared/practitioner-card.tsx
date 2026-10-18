"use client";

import Image from "next/image";
import Link from "next/link";
import { Star, MapPin, Heart, Trophy, Sparkles, ShieldCheck } from "lucide-react";

import type { AvailabilityWindow } from "@/lib/queries/availability-window";
import { useTranslations } from "next-intl";
import { firstNameOf, initialsOf } from "@/lib/utils/names";
import { useFavorites } from "@/lib/mutations/use-favorites";
import { StartConversationButton } from "@/components/messaging/start-conversation-button";
import { bookingHref, practitionerHref } from "@/lib/packages/book-with-package";
import { cn } from "@/lib/utils";

export interface PractitionerCardData {
  id: string;
  name: string;
  /** The main treatment type — the first chip. */
  domain: string;
  /** Every treatment type, in the viewer's language; `domain` is the first. */
  domains?: string[];
  /** Client notes 2026-10-04 (part 3) — the therapist's specialties, localised. */
  specialties?: string[];
  /** The profile price — what the card shows when there is no `priceRange`. */
  price: number;
  /**
   * Lowest–highest price across the approved treatment types (client notes
   * 2026-10-04, part 3). Null or absent: `price`.
   */
  priceRange?: { min: number; max: number } | null;
  city: string;
  rating: string;
  reviews: number;
  availability: AvailabilityWindow | null;
  isRecommended?: boolean;
  /** Terms §11.1 — a spa venue; its own terms apply when booking. */
  isSpa?: boolean;
  /** Admin requirements 2026-09 — the clinic has a protected space (מרחב מוגן). */
  hasProtectedSpace?: boolean;
  bio: string;
  image: string;
  isFavorite?: boolean;
}

/** #19 — badge copy per availability window, keyed into the message files. */
const AVAILABILITY_KEYS: Record<AvailabilityWindow, string> = {
  today: "availableToday",
  tomorrow: "availableTomorrow",
  this_week: "availableThisWeek",
  next_week: "availableNextWeek",
};

// Figma put a "+10" credits figure beside this check. There is no per-therapist
// credits number behind it, so it was the same invented count on every card
// (QA 2026-09-28: no hardcoded counts) — only the verified check stays.
function VerifiedBadge() {
  return (
    <div className="flex items-center gap-[4px]">
      <svg width="21" height="21" viewBox="0 0 21 21" fill="none" aria-hidden>
        <circle cx="10.5" cy="10.5" r="10.5" fill="#dcfce7" />
        <circle cx="10.5" cy="10.5" r="5.75" fill="#7de4a8" stroke="white" strokeWidth="0.3" />
        <path d="M8 10.5L9.8 12.3L13 8.7" stroke="white" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

/**
 * The heart — PRD §8.2. Reads and writes the shared favorites cache
 * (lib/mutations/use-favorites.ts), so it shows the patient's real state on
 * every page and a tap is reflected everywhere at once. Exported for places
 * that list therapists without the full card (the assistant's results).
 *
 * `isFavorite` on the data is only the starting value until the patient's
 * saved ids have loaded.
 */
export function FavoriteHeartButton({
  practitionerId,
  initialFavorite = false,
  className,
}: {
  practitionerId: string;
  initialFavorite?: boolean;
  className?: string;
}) {
  const tSite = useTranslations("sitePlus");
  const { isFavorite, toggle } = useFavorites();
  const favorite = isFavorite(practitionerId, initialFavorite);

  return (
    <button
      type="button"
      onClick={() => toggle(practitionerId, favorite)}
      aria-label={tSite(favorite ? "favorites.remove" : "favorites.add")}
      aria-pressed={favorite}
      className={cn(
        "size-[28px] rounded-full bg-white/80 flex items-center justify-center hover:bg-white transition-colors",
        className
      )}
    >
      <Heart
        className={`size-[16px] ${favorite ? "fill-red-500 text-red-500" : "text-muted-foreground"}`}
      />
    </button>
  );
}

/** Chips that fit on the card's one tag line; the rest fold into "+N". */
const VISIBLE_TAGS = 3;

type CardTag = { name: string; kind: "domain" | "specialty" };

/**
 * The tag line: the main treatment type, then the specialties (client notes
 * 2026-10-04, part 3), then any other treatment types — so the specialties
 * show even for a therapist with several types.
 */
function cardTags(p: PractitionerCardData): CardTag[] {
  const domains = p.domains?.length ? p.domains : p.domain ? [p.domain] : [];
  const ordered: CardTag[] = [
    ...domains.slice(0, 1).map((name) => ({ name, kind: "domain" as const })),
    ...(p.specialties ?? []).map((name) => ({ name, kind: "specialty" as const })),
    ...domains.slice(1).map((name) => ({ name, kind: "domain" as const })),
  ];
  const seen = new Set<string>();
  return ordered.filter((tag) => {
    if (!tag.name || seen.has(tag.name)) return false;
    seen.add(tag.name);
    return true;
  });
}

interface PractitionerCardProps {
  practitioner: PractitionerCardData;
  showBookButton?: boolean;
  /**
   * A package the patient is redeeming (client notes 2026-10-04, part 3): the
   * profile and booking links carry it, so the booking pays with it when it
   * covers this therapist. See lib/packages/book-with-package.ts.
   */
  redeemPackageId?: string | null;
}

export function PractitionerCard({
  practitioner: p,
  showBookButton = true,
  redeemPackageId,
}: PractitionerCardProps) {
  const t = useTranslations("practitionerCard");
  const tOptions = useTranslations("bookingOptions");
  const tProfile = useTranslations("profile");
  const tFix = useTranslations("discoveryFix");
  const tMore = useTranslations("discoveryMore");

  const tags = cardTags(p);
  const shownTags = tags.slice(0, VISIBLE_TAGS);
  const hiddenTags = tags.slice(VISIBLE_TAGS);
  // One price, or the range across the approved treatment types.
  const priceMin = p.priceRange?.min ?? p.price;
  const priceMax = Math.max(p.priceRange?.max ?? priceMin, priceMin);

  return (
    <div className="flex min-h-[408px] w-full shrink-0 flex-col overflow-hidden rounded-[20px] bg-white shadow-[0px_4px_21px_0px_rgba(0,0,0,0.07)]">
      {/* Top — avatar area with gradient bg */}
      <div
        className="relative h-[177px] w-full rounded-t-[20px] overflow-hidden border border-white"
        style={{ background: "linear-gradient(to bottom, #ebecec 4%, white 120%)" }}
      >
        <div className="absolute left-1/2 -translate-x-1/2 top-[6px] w-[66%] min-w-[160px] h-[170px] rounded-[12px] overflow-hidden">
          {p.image ? (
            <Image src={p.image} alt={p.name} fill className="object-cover" />
          ) : (
            <div
              aria-hidden
              className="flex h-full w-full items-center justify-center bg-primary/10 text-[44px] font-semibold text-primary"
            >
              {initialsOf(p.name)}
            </div>
          )}
        </div>

        {/* Client notes 2026-10-04 (part 3) — a protected space at the clinic.
            The reading-start corner; the end one holds the other badges. */}
        {p.hasProtectedSpace && (
          <span
            title={tProfile("protectedSpace")}
            className="absolute start-[10px] top-[9px] flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-primary"
          >
            <ShieldCheck className="size-3" aria-hidden />
            {tMore("protectedSpace")}
          </span>
        )}

        <div className="absolute end-[10px] top-[9px] flex items-center gap-2">
          {/* #21 — granted by admin; absent for everyone else */}
          {p.isRecommended && (
            <span className="flex items-center gap-1 rounded-full bg-[#e9deff] px-2 py-0.5 text-[11px] font-medium text-[#7c4dff]">
              <Trophy className="size-3" />
              {t("recommended")}
            </span>
          )}
          {p.isSpa && (
            <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
              <Sparkles className="size-3" />
              {tOptions("spaBadge")}
            </span>
          )}
          <VerifiedBadge />
        </div>

        <div className="absolute bottom-[10px] inset-x-[10px] flex items-center justify-between">
          {/* #17.1 — no badge simply means nothing free in the next fortnight;
              the card still renders so the patient can message them. */}
          {p.availability ? (
            <div className="flex items-center gap-1 bg-[#eefff3] rounded-full h-[28px] px-[10px]">
              <span className="text-[14px] text-[#0d8a27]">
                {t(AVAILABILITY_KEYS[p.availability])}
              </span>
              <div className="size-[8px] rounded-full bg-[#00d22c]" />
            </div>
          ) : (
            <span />
          )}
          <FavoriteHeartButton practitionerId={p.id} initialFavorite={Boolean(p.isFavorite)} />
        </div>
      </div>

      {/* Bottom — info area */}
      <div className="flex flex-col flex-1 bg-white border border-white rounded-b-[20px] p-[10px]">
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-[14px] items-start">
            {/* One line, whatever the count: long names shorten with an
                ellipsis (full name on hover) and the rest fold into "+N", so
                the card keeps its fixed height. */}
            <div className="flex items-center gap-1.5 h-[24px] w-full min-w-0 overflow-hidden">
              {shownTags.map((tag) => (
                <span
                  key={tag.name}
                  title={tag.name}
                  className={cn(
                    "flex items-center min-w-0 h-[24px] px-[10px] rounded-full border",
                    tag.kind === "domain" ? "border-[#d7d7d7]" : "border-primary/15 bg-primary/5"
                  )}
                  style={
                    tag.kind === "domain"
                      ? { backgroundImage: "linear-gradient(104deg, #ebecec 161%, white 99%)" }
                      : undefined
                  }
                >
                  <span
                    className={cn(
                      "truncate text-[12px]",
                      tag.kind === "domain" ? "font-light text-black" : "text-primary"
                    )}
                  >
                    {tag.name}
                  </span>
                </span>
              ))}
              {hiddenTags.length > 0 && (
                <span
                  title={hiddenTags.map((tag) => tag.name).join(", ")}
                  className="flex shrink-0 items-center h-[24px] px-2 rounded-full bg-[#f4f7f7] text-[12px] text-[#575757]"
                >
                  <span aria-hidden dir="ltr">
                    {tMore("moreTags", { count: hiddenTags.length })}
                  </span>
                  <span className="sr-only">
                    {tMore("moreTagsLabel", {
                      count: hiddenTags.length,
                      names: hiddenTags.map((tag) => tag.name).join(", "),
                    })}
                  </span>
                </span>
              )}
            </div>

            <div className="flex flex-col gap-[10px] items-start w-full">
              <div className="flex flex-col gap-[6px] items-start w-full">
                {/* Client notes 2026-10-04 §7 — the price was a 12px chip among
                    the tags; it now sits opposite the name, large and bold.
                    Name first in the DOM, so it reads first; price at the end. */}
                <div className="flex items-baseline justify-between gap-3 w-full">
                  <p className="min-w-0 truncate text-[20px] font-medium text-black">
                    {firstNameOf(p.name)}
                  </p>
                  {/* Part 3 — a range across the treatment types ("200–350₪"),
                      kept left-to-right so it reads low to high in Hebrew too. */}
                  {priceMin > 0 && (
                    <p className="shrink-0 whitespace-nowrap">
                      <span dir="ltr" className="text-[22px] font-bold leading-none text-primary">
                        {priceMax > priceMin
                          ? tMore("priceRange", { min: priceMin, max: priceMax })
                          : `${priceMin}₪`}
                      </span>
                      <span className="ms-1 text-[13px] font-light text-muted-foreground">{tProfile("perTreatment")}</span>
                    </p>
                  )}
                </div>
                <p className="text-[14px] font-light text-[#9f9f9f] leading-[18px] text-start w-full line-clamp-2">
                  {p.bio}
                </p>
              </div>

              <div className="flex items-center justify-between w-full">
                <div className="flex items-center gap-1">
                  <MapPin className="size-[20px] text-accent" />
                  <span className="text-[14px] text-black">{p.city}</span>
                </div>
                <div className="flex items-center gap-[6px]">
                  <Star className="size-[20px] fill-[#f5a623] text-[#f5a623]" />
                  <span className="text-[16px] text-black">
                    <span className="font-normal">{p.rating} </span>
                    {/* "31 דירוגים", not "דרוג 31" (client notes 2026-10-04 §7) */}
                    <span className="font-light">({tFix("ratingsCount", { count: p.reviews })})</span>
                  </span>
                </div>
              </div>
            </div>

            <div className="w-full h-px bg-border" />
          </div>

            <div className="flex w-full items-stretch gap-2">
            {showBookButton && (
              <Link
                href={bookingHref(p.id, redeemPackageId)}
                className="flex min-h-[44px] flex-1 items-center justify-center rounded-[8px] bg-accent p-[10px] text-center text-[15px] leading-tight text-black"
              >
                {t("book")}
              </Link>
            )}
            <Link
              href={practitionerHref(p.id, redeemPackageId)}
              className={`flex min-h-[44px] items-center justify-center rounded-[8px] bg-[#f4f7f7] p-[10px] text-center text-[15px] leading-tight text-black ${showBookButton ? "flex-1" : "flex-1"}`}
            >
              {t("viewProfile")}
            </Link>
            {/* Client notes 2026-10-04 §4 — message the therapist from the card */}
            <StartConversationButton
              practitionerId={p.id}
              compact
              className="flex size-[44px] shrink-0 items-center justify-center rounded-[8px] bg-[#f4f7f7] text-black disabled:opacity-60"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
