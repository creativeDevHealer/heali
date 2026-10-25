"use client";

import { MapPin, Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

/**
 * Filtering by the map — client notes 2026-10-25 ("there is a map; the
 * filtering should be by the map"), the Airbnb/Booking pattern. Shared by the
 * Google map and the OpenStreetMap fallback, which both only report moves; the
 * page owns what a move means.
 */

/**
 * One slot at the top of the map: "search as the map moves" until the visitor
 * moves the map with it off, then "search this area" in its place — one
 * control at a time, so it fits a 320px screen. Centred with room on both
 * sides for the map's own corner controls (Leaflet's zoom, Google's
 * full-screen).
 */
export function MapAreaControls({
  pending,
  searchAsMove,
  onSearchArea,
  onSearchAsMoveChange,
}: {
  /** The visitor moved the map since the last search. */
  pending: boolean;
  searchAsMove: boolean;
  onSearchArea: () => void;
  onSearchAsMoveChange: (on: boolean) => void;
}) {
  const t = useTranslations("discovery.mapArea");
  const pill =
    "pointer-events-auto flex min-h-10 max-w-full items-center gap-2 rounded-full border border-border bg-white px-4 py-1.5 text-start leading-tight shadow-lg";

  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center px-14">
      {pending && !searchAsMove ? (
        <button
          type="button"
          onClick={onSearchArea}
          className={cn(pill, "text-[14px] font-medium text-primary hover:bg-muted")}
        >
          <Search className="size-4 shrink-0" aria-hidden />
          <span>{t("searchThisArea")}</span>
        </button>
      ) : (
        <label className={cn(pill, "cursor-pointer text-[13px] text-black")}>
          <input
            type="checkbox"
            checked={searchAsMove}
            onChange={(e) => onSearchAsMoveChange(e.target.checked)}
            className="size-4 shrink-0 cursor-pointer accent-primary"
          />
          <span>{t("searchAsMove")}</span>
        </label>
      )}
    </div>
  );
}

/** "Filtered by map area", removable — over the list and the map alike. */
export function MapAreaChip({ onClear, className }: { onClear: () => void; className?: string }) {
  const t = useTranslations("discovery.mapArea");
  return (
    <div
      className={cn(
        "inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-accent/25 ps-3 pe-1 text-[13px] text-primary",
        className
      )}
    >
      <MapPin className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{t("chip")}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label={t("clear")}
        title={t("clear")}
        className="flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-accent/40"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

/**
 * Nobody in the searched area. Kept small and at the bottom so the map stays
 * usable behind it — the way out is moving the map.
 */
export function MapAreaEmptyNotice() {
  const t = useTranslations("discovery.mapArea");
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-8 z-[500] flex justify-center">
      <p className="max-w-full rounded-[10px] bg-white px-4 py-2.5 text-center text-[14px] text-black shadow-lg">
        {t("emptyArea")}
      </p>
    </div>
  );
}
