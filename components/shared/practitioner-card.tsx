"use client";

import Image from "next/image";
import Link from "next/link";
import { Star, MapPin, Heart, Trophy, Sparkles } from "lucide-react";

import type { AvailabilityWindow } from "@/lib/queries/availability-window";
import { useTranslations } from "next-intl";
import { firstNameOf, initialsOf } from "@/lib/utils/names";
import { useFavorites } from "@/lib/mutations/use-favorites";
import { cn } from "@/lib/utils";

export interface PractitionerCardData {
  id: string;
  name: string;
  domain: string;
  price: number;
  city: string;
  rating: string;
  reviews: number;
  availability: AvailabilityWindow | null;
  isRecommended?: boolean;
  /** Terms §11.1 — a spa venue; its own terms apply when booking. */
  isSpa?: boolean;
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

interface PractitionerCardProps {
  practitioner: PractitionerCardData;
  showBookButton?: boolean;
}

export function PractitionerCard({ practitioner: p, showBookButton = true }: PractitionerCardProps) {
  const t = useTranslations("practitionerCard");
  const tOptions = useTranslations("bookingOptions");

  return (
    <div className="flex flex-col w-full h-[408px] shadow-[0px_4px_21px_0px_rgba(0,0,0,0.07)] shrink-0 rounded-[20px] overflow-hidden bg-white">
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
            <div className="flex items-center gap-2">
              <div
                className="flex items-center justify-end h-[24px] px-[10px] rounded-full border border-[#d7d7d7]"
                style={{ backgroundImage: "linear-gradient(104deg, #ebecec 161%, white 99%)" }}
              >
                <span className="text-[12px] font-light text-black whitespace-nowrap">{p.domain}</span>
              </div>
              <div
                className="flex items-center justify-end h-[24px] px-[10px] rounded-full border border-[#d7d7d7]"
                style={{ backgroundImage: "linear-gradient(112deg, #ebecec 161%, white 99%)" }}
              >
                <span className="text-[12px] font-light text-black whitespace-nowrap">{t("pricePerTreatment")} {p.price}₪</span>
              </div>
            </div>

            <div className="flex flex-col gap-[10px] items-start w-full">
              <div className="flex flex-col gap-[6px] items-start w-full">
                <p className="text-[20px] font-medium text-black whitespace-nowrap">
                  {firstNameOf(p.name)}
                </p>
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
                    <span className="font-light">({t("reviews")} {p.reviews})</span>
                  </span>
                </div>
              </div>
            </div>

            <div className="w-full h-px bg-border" />
          </div>

          <div className="flex items-center gap-2 w-full">
            {showBookButton && (
              <Link
                href={`/practitioners/${p.id}/book`}
                className="flex items-center justify-center flex-1 rounded-[8px] bg-accent p-[10px] text-[16px] text-black"
              >
                {t("book")}
              </Link>
            )}
            <Link
              href={`/practitioners/${p.id}`}
              className={`flex items-center justify-center rounded-[8px] bg-[#f4f7f7] p-[10px] text-[16px] text-black ${showBookButton ? "flex-1" : "flex-1"}`}
            >
              {t("viewProfile")}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
