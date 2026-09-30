"use client";

import { useId, useMemo, useState } from "react";
import { Search, ChevronDown, Star, X, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocationPicker } from "@/components/shared/location-picker";
import { useTranslations } from "next-intl";
import { ISRAEL_CITIES } from "@/lib/constants/israel-cities";
import { NEAR_ME_DEFAULT_RADIUS_KM, RADIUS_OPTIONS_KM } from "@/lib/maps/radius";

interface FilterDomain {
  id: string;
  name: string;
}

interface FilterPackage {
  id: string;
  name: string;
}

/** PRD §6.2 — an area and the cities listed in it (the seeded areas/cities tables). */
interface FilterArea {
  id: string;
  name: string;
  cities: string[];
}

interface DiscoveryFiltersProps {
  domains: FilterDomain[];
  cities: string[];
  areas?: FilterArea[];
  /** #18.1 — the admin's package catalogue, straight from the DB. */
  packages?: FilterPackage[];
  /** #24 — bounds come from real practitioner prices, not a fixed 0–500. */
  priceRange?: { min: number; max: number };
  onApply: (filters: FilterValues) => void;
  initialValues?: Partial<FilterValues>;
  isMobile?: boolean;
  onClose?: () => void;
  /**
   * QA 2026-09-28 §4 — the server has the Maps key, so a city can be widened
   * to a radius. Off: the area filter is exactly what it was.
   */
  geoEnabled?: boolean;
}

export interface FilterValues {
  search: string;
  domainId: string;
  packageId: string;
  /** An `areas` row id; "" for every area. */
  areaId: string;
  city: string;
  gender: string;
  language: string;
  minPrice: number;
  maxPrice: number;
  minRating: number;
  sortBy: string;
  nearMe: boolean;
  /** 0 = the city itself only; otherwise km from the city's centre. */
  radiusKm: number;
}

// The stored `value` stays Hebrew — it is written to practitioner_profiles.languages
// and fed straight into `.contains("languages", [value])`, so it must never change —
// while `key` picks the label to display under sharedUi.languages. Same pairing as
// the practitioner onboarding language step.
const LANGUAGES = [
  { value: "עברית", key: "hebrew" },
  { value: "אנגלית", key: "english" },
  { value: "רוסית", key: "russian" },
  { value: "ערבית", key: "arabic" },
  { value: "צרפתית", key: "french" },
  { value: "ספרדית", key: "spanish" },
] as const;
const GENDERS = [
  { value: "", key: "all" },
  { value: "male", key: "male" },
  { value: "female", key: "female" },
] as const;

export function DiscoveryFilters({
  domains,
  cities,
  areas = [],
  packages = [],
  priceRange,
  onApply,
  initialValues,
  isMobile,
  onClose,
  geoEnabled = false,
}: DiscoveryFiltersProps) {
  const t = useTranslations("discovery");
  const tPlus = useTranslations("sitePlus.discovery");
  const tCommon = useTranslations("common");
  const tShared = useTranslations("sharedUi");
  const tLang = useTranslations("sharedUi.languages");
  const tDiscovery = useTranslations("discoveryPlus");
  const priceFloor = priceRange?.min ?? 0;
  const priceCeiling = priceRange?.max ?? 500;

  const [search, setSearch] = useState(initialValues?.search ?? "");
  const [domainId, setDomainId] = useState(initialValues?.domainId ?? "");
  const [packageId, setPackageId] = useState(initialValues?.packageId ?? "");
  const [areaId, setAreaId] = useState(initialValues?.areaId ?? "");
  const [city, setCity] = useState(initialValues?.city ?? "");
  const [gender, setGender] = useState(initialValues?.gender ?? "");
  const [language, setLanguage] = useState(initialValues?.language ?? "");
  // #24 — one handle, not two. It reads as "up to ₪X", so only the ceiling moves.
  //
  // Held as null until the user drags it. The real bounds arrive asynchronously,
  // so deriving the displayed value (rather than syncing state in an effect)
  // means an untouched handle tracks the ceiling automatically.
  const [maxPriceOverride, setMaxPrice] = useState<number | null>(
    initialValues?.maxPrice ?? null
  );
  const maxPrice = maxPriceOverride ?? priceCeiling;
  const [minRating, setMinRating] = useState(initialValues?.minRating ?? 0);
  const [nearMe, setNearMe] = useState(initialValues?.nearMe ?? false);
  const [radiusKm, setRadiusKm] = useState(initialValues?.radiusKm ?? 0);
  // The sidebar and the mobile sheet can both be mounted, so no fixed id.
  const radiusId = useId();
  const locationId = useId();

  // With a radius, the city is only the centre of a circle, so any listed
  // city is a sensible choice — not just the ones a therapist lives in.
  // PRD §6.2 — once an area is picked, only the cities listed under it.
  const areaCities = useMemo(
    () => areas.find((a) => a.id === areaId)?.cities ?? null,
    [areas, areaId]
  );
  const cityOptions = useMemo(() => {
    const all = geoEnabled
      ? [...new Set([...cities, ...ISRAEL_CITIES])].sort((a, b) => a.localeCompare(b, "he"))
      : cities;
    return areaCities ? all.filter((c) => areaCities.includes(c)) : all;
  }, [geoEnabled, cities, areaCities]);

  const handleAreaChange = (nextAreaId: string) => {
    setAreaId(nextAreaId);
    // A city outside the new area would leave the two filters matching nobody.
    const nextCities = areas.find((a) => a.id === nextAreaId)?.cities;
    if (nextCities && city && !nextCities.includes(city)) {
      setCity("");
      setRadiusKm(0);
      setNearMe(false);
    }
  };

  // #22 — "near my location" opens the location picker, which resolves a
  // geolocation fix to the nearest cities and sets the one the patient picks.
  // The separate "+" button next to the area dropdown is gone (#23).
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  const handleNearMe = () => {
    if (nearMe) {
      // Tapping an active filter clears it, city included.
      setNearMe(false);
      setCity("");
      setRadiusKm(0);
      return;
    }
    setShowLocationPicker(true);
  };

  const handleApply = () => {
    onApply({
      search,
      domainId,
      packageId,
      areaId,
      city,
      gender,
      language,
      minPrice: priceFloor,
      maxPrice,
      minRating,
      sortBy: "",
      nearMe,
      radiusKm: city ? radiusKm : 0,
    });
    onClose?.();
  };

  const handleReset = () => {
    setSearch("");
    setDomainId("");
    setPackageId("");
    setAreaId("");
    setCity("");
    setGender("");
    setLanguage("");
    setMaxPrice(null);
    setMinRating(0);
    setNearMe(false);
    setRadiusKm(0);
    onApply({
      search: "",
      domainId: "",
      packageId: "",
      areaId: "",
      city: "",
      gender: "",
      language: "",
      minPrice: priceFloor,
      maxPrice: priceCeiling,
      minRating: 0,
      sortBy: "",
      nearMe: false,
      radiusKm: 0,
    });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h3 className="text-[20px] font-semibold text-black">{t("filters")}</h3>
        {isMobile && onClose && (
          <button type="button" onClick={onClose} aria-label={tCommon("close")}>
            <X className="size-5 text-muted-foreground" aria-hidden />
          </button>
        )}
      </div>

      {/* Free text search */}
      <div className="relative">
        <Search className="absolute top-1/2 right-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("freeSearch")}
          className="pe-10 h-[50px]"
        />
      </div>

      {/* Domain */}
      <div className="flex flex-col gap-2">
        <label className="text-[14px] font-medium text-black">{t("byCategory")}</label>
        <div className="relative">
          <select
            value={domainId}
            onChange={(e) => setDomainId(e.target.value)}
            className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
          >
            <option value="">{t("all")}</option>
            {domains.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <ChevronDown className="absolute top-1/2 left-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
        </div>
      </div>

      {/* Package — #18.1. Always rendered, whether or not the patient owns a
          package, so they can explore what a package would get them before
          buying one. Hidden only when admin has defined no packages at all. */}
      {packages.length > 0 && (
        <div className="flex flex-col gap-2">
          <label className="text-[14px] font-medium text-black" htmlFor="packageFilter">
            {t("byPackage")}
          </label>
          <div className="relative">
            <select
              id="packageFilter"
              value={packageId}
              onChange={(e) => setPackageId(e.target.value)}
              className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
            >
              <option value="">{t("all")}</option>
              {packages.map((pkg) => (
                <option key={pkg.id} value={pkg.id}>{pkg.name}</option>
              ))}
            </select>
            <ChevronDown className="absolute top-1/2 left-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
          </div>
        </div>
      )}

      {/* Area — PRD §6.2: each area is the list of cities in it (seeded
          areas/cities tables); a therapist matches through any clinic city. */}
      {areas.length > 0 && (
        <div className="flex flex-col gap-2">
          <label className="text-[14px] font-medium text-black" htmlFor={`${locationId}-area`}>
            {t("byArea")}
          </label>
          <div className="relative">
            <select
              id={`${locationId}-area`}
              value={areaId}
              onChange={(e) => handleAreaChange(e.target.value)}
              className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
            >
              <option value="">{t("all")}</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
            <ChevronDown className="absolute top-1/2 end-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
          </div>
        </div>
      )}

      {/* City — any of a therapist's clinic cities */}
      <div className="flex flex-col gap-2">
        <label className="text-[14px] font-medium text-black" htmlFor={`${locationId}-city`}>
          {tDiscovery("byCity")}
        </label>
        <div className="relative">
          <select
            id={`${locationId}-city`}
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
              if (!e.target.value) setRadiusKm(0);
            }}
            className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
          >
            <option value="">{t("all")}</option>
            {cityOptions.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <ChevronDown className="absolute top-1/2 left-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
        </div>
        {/* QA 2026-09-28 §4 — how far from the chosen city. Only with the Maps
            key and once a city is picked; "this city only" is the old filter. */}
        {geoEnabled && city && (
          <div className="relative">
            <label htmlFor={radiusId} className="sr-only">
              {tPlus("radiusLabel")}
            </label>
            <select
              id={radiusId}
              value={radiusKm}
              onChange={(e) => setRadiusKm(Number(e.target.value))}
              className="w-full h-[44px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
            >
              <option value={0}>{tPlus("radiusCityOnly")}</option>
              {RADIUS_OPTIONS_KM.map((km) => (
                <option key={km} value={km}>
                  {tPlus("radiusWithin", { km })}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute top-1/2 end-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
          </div>
        )}
        <button
          type="button"
          onClick={handleNearMe}
          aria-pressed={nearMe}
          className={`flex items-center gap-2 h-[44px] px-3 rounded-[10px] border text-[14px] transition-colors ${
            nearMe
              ? "border-primary bg-primary/10 text-primary"
              : "border-border-input bg-white text-black hover:bg-muted/10"
          }`}
        >
          <MapPin className="size-4" />
          {nearMe && city ? city : t("nearMe")}
        </button>
      </div>

      <LocationPicker
        open={showLocationPicker}
        onOpenChange={setShowLocationPicker}
        currentCity={city}
        onSelect={(picked) => {
          setCity(picked);
          setNearMe(true);
          // "Near me" is its own place; an area picked earlier could exclude it.
          setAreaId("");
          // "Near me" means around here, not strictly inside one city's limits.
          if (geoEnabled && radiusKm === 0) setRadiusKm(NEAR_ME_DEFAULT_RADIUS_KM);
        }}
      />

      {/* Gender */}
      <div className="flex flex-col gap-2">
        <label className="text-[14px] font-medium text-black">{t("byGender")}</label>
        <div className="relative">
          <select
            value={gender}
            onChange={(e) => setGender(e.target.value)}
            className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
          >
            {GENDERS.map((g) => (
              <option key={g.value} value={g.value}>{t(g.key)}</option>
            ))}
          </select>
          <ChevronDown className="absolute top-1/2 left-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
        </div>
      </div>

      {/* Language */}
      <div className="flex flex-col gap-2">
        <label className="text-[14px] font-medium text-black">{t("language")}</label>
        <div className="relative">
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
          >
            <option value="">{t("all")}</option>
            {LANGUAGES.map((lang) => (
              <option key={lang.value} value={lang.value}>{tLang(lang.key)}</option>
            ))}
          </select>
          <ChevronDown className="absolute top-1/2 left-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
        </div>
      </div>

      {/* Price — #24: a single handle over the real min/max on the platform */}
      <div className="flex flex-col gap-2">
        <label className="text-[14px] font-medium text-black" htmlFor="maxPrice">
          {t("upTo")} ₪{maxPrice}
        </label>
        <input
          id="maxPrice"
          type="range"
          min={priceFloor}
          max={priceCeiling}
          step={10}
          value={maxPrice}
          onChange={(e) => setMaxPrice(Number(e.target.value))}
          className="w-full accent-primary"
        />
        <div className="flex justify-between text-[12px] text-muted-foreground">
          <span>₪{priceFloor}</span>
          <span>₪{priceCeiling}</span>
        </div>
      </div>

      {/* Rating */}
      <div className="flex flex-col gap-2">
        <label className="text-[14px] font-medium text-black flex items-center gap-1">
          <Star className="size-4 fill-[#f5a623] text-[#f5a623]" />
          {t("minRating")}: {minRating} {t("stars")}
        </label>
        <input
          type="range"
          min={0}
          max={5}
          step={0.5}
          value={minRating}
          onChange={(e) => setMinRating(Number(e.target.value))}
          className="w-full accent-primary"
        />
      </div>

      {/* Action buttons */}
      <div className="flex flex-col gap-2 mt-2">
        <Button onClick={handleApply} className="w-full bg-accent text-black hover:bg-accent/90">
          {tShared("search")}
        </Button>
        <Button onClick={handleReset} variant="ghost" className="w-full text-muted-foreground">
          {tShared("resetFilters")}
        </Button>
      </div>
    </div>
  );
}
