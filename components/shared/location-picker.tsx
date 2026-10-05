"use client";

import { useMemo, useState } from "react";
import { Crosshair, MapPin, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ISRAEL_CITIES, searchCities } from "@/lib/constants/israel-cities";
import { citiesNear, type NearbyCity } from "@/lib/constants/city-coordinates";
import { cn } from "@/lib/utils";

/**
 * Location selection behind "near my location" — patient note P22.
 *
 * The button used to set a flag that changed nothing. This turns it into a real
 * choice: the browser's geolocation fix is resolved to the nearest cities by
 * distance, and picking one sets the city the search actually filters by.
 *
 * There is no tile map: the Google Maps key is still outstanding with the
 * client, and a map that can't load is worse than a list that works. The
 * distance-ranked list answers the same question — "who is near me" — and the
 * component is shaped so a map view drops in above the list when the key
 * arrives.
 */
export function LocationPicker({
  open,
  onOpenChange,
  onSelect,
  currentCity,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (city: string) => void;
  currentCity?: string;
}) {
  const t = useTranslations("sharedUi");
  const [nearby, setNearby] = useState<NearbyCity[] | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  const locate = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError(t("geolocationUnsupported"));
      return;
    }
    setIsLocating(true);
    setError("");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setNearby(
          citiesNear({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          })
        );
        setIsLocating(false);
      },
      () => {
        // Denied or unavailable — the manual list below still works, so this
        // is a message rather than a dead end.
        setError(t("locateFailed"));
        setIsLocating(false);
      },
      { timeout: 10_000 }
    );
  };

  const filteredCities = useMemo(() => {
    // Every locality is listed now (client notes 2026-10-04), so the search is
    // the spelling-tolerant one the registration forms use.
    const q = search.trim();
    return q ? searchCities(q, 40) : ISRAEL_CITIES.slice(0, 40);
  }, [search]);

  const pick = (city: string) => {
    onSelect(city);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] max-w-[480px] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("locationTitle")}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <Button
            variant="secondary"
            className="bg-[#f4f7f7]"
            onClick={locate}
            disabled={isLocating}
          >
            {isLocating ? (
              <Spinner size="sm" />
            ) : (
              <>
                <Crosshair className="size-4" />
                {t("locateMe")}
              </>
            )}
          </Button>

          {error && <p className="text-[14px] text-destructive">{error}</p>}

          {nearby && nearby.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-[14px] font-medium text-foreground">{t("closestToYou")}</span>
              <ul className="flex flex-col gap-1.5">
                {nearby.map((city) => (
                  <li key={city.name}>
                    <button
                      type="button"
                      onClick={() => pick(city.name)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-[10px] border px-3 py-2.5 text-[15px] transition-colors",
                        currentCity === city.name
                          ? "border-primary bg-primary/5 font-medium text-primary"
                          : "border-border-input bg-white text-foreground hover:border-primary/40"
                      )}
                    >
                      <span className="shrink-0 tabular-nums text-[13px] text-muted-foreground">
                        {city.km} {t("km")}
                      </span>
                      <span className="flex min-w-0 items-center gap-2">
                        <MapPin className="size-4 shrink-0 text-primary" />
                        <span className="truncate">{city.name}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <span className="text-[14px] font-medium text-foreground">{t("orPickFromList")}</span>
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("citySearchPlaceholder")}
                className="ps-9"
              />
            </div>
            <div className="max-h-[220px] overflow-auto rounded-[10px] border border-border-input">
              {filteredCities.length === 0 ? (
                <p className="p-4 text-[14px] text-muted-foreground">{t("noCityFound")}</p>
              ) : (
                filteredCities.map((city) => (
                  <button
                    key={city}
                    type="button"
                    onClick={() => pick(city)}
                    className={cn(
                      "block w-full border-b border-border px-3 py-2.5 text-right text-[15px] transition-colors last:border-0 hover:bg-muted",
                      currentCity === city ? "font-medium text-primary" : "text-foreground"
                    )}
                  >
                    {city}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
