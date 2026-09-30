"use client";

import { Heart } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFavorites } from "@/lib/mutations/use-favorites";

/**
 * "Save to favorites" on the public profile — PRD §8.2, Figma 1:7855 / 1:8263
 * ("שמירה במועדפים" ↔ "הסרה מהמועדפים"). It used to be a button with no
 * handler. Shares the favorites cache with every card, so the heart on this
 * therapist's card elsewhere agrees with it; a signed-out visitor is taken to
 * log in and brought back here.
 */
export function FavoriteButton({ practitionerId }: { practitionerId: string }) {
  const tSite = useTranslations("sitePlus");
  const { isFavorite, toggle } = useFavorites();
  const favorite = isFavorite(practitionerId);

  return (
    <button
      type="button"
      onClick={() => toggle(practitionerId, favorite)}
      aria-pressed={favorite}
      className="flex items-center justify-center gap-2 w-full h-[44px] rounded-[8px] bg-[#f4f7f7] text-[16px] text-black"
    >
      <Heart className={`size-4 ${favorite ? "fill-red-500 text-red-500" : ""}`} />
      {tSite(favorite ? "favorites.remove" : "favorites.add")}
    </button>
  );
}
