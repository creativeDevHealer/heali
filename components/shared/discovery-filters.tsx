"use client";

import { useState } from "react";
import { Search, ChevronDown, Star, X, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LocationPicker } from "@/components/shared/location-picker";
import { useTranslations } from "next-intl";

interface FilterDomain {
  id: string;
  name: string;
}

interface FilterPackage {
  id: string;
  name: string;
}

interface DiscoveryFiltersProps {
  domains: FilterDomain[];
  cities: string[];
  /** #18.1 — the admin's package catalogue, straight from the DB. */
  packages?: FilterPackage[];
  /** #24 — bounds come from real practitioner prices, not a fixed 0–500. */
  priceRange?: { min: number; max: number };
  onApply: (filters: FilterValues) => void;
  initialValues?: Partial<FilterValues>;
  isMobile?: boolean;
  onClose?: () => void;
}

export interface FilterValues {
  search: string;
  domainId: string;
  packageId: string;
  city: string;
  gender: string;
  language: string;
  minPrice: number;
  maxPrice: number;
  minRating: number;
  sortBy: string;
  nearMe: boolean;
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
  packages = [],
  priceRange,
  onApply,
  initialValues,
  isMobile,
  onClose,
}: DiscoveryFiltersProps) {
  const t = useTranslations("discovery");
  const tShared = useTranslations("sharedUi");
  const tLang = useTranslations("sharedUi.languages");
  const priceFloor = priceRange?.min ?? 0;
  const priceCeiling = priceRange?.max ?? 500;

  const [search, setSearch] = useState(initialValues?.search ?? "");
  const [domainId, setDomainId] = useState(initialValues?.domainId ?? "");
  const [packageId, setPackageId] = useState(initialValues?.packageId ?? "");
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

  // #22 — "near my location" opens the location picker, which resolves a
  // geolocation fix to the nearest cities and sets the one the patient picks.
  // The separate "+" button next to the area dropdown is gone (#23).
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  const handleNearMe = () => {
    if (nearMe) {
      // Tapping an active filter clears it, city included.
      setNearMe(false);
      setCity("");
      return;
    }
    setShowLocationPicker(true);
  };

  const handleApply = () => {
    onApply({
      search,
      domainId,
      packageId,
      city,
      gender,
      language,
      minPrice: priceFloor,
      maxPrice,
      minRating,
      sortBy: "",
      nearMe,
    });
    onClose?.();
  };

  const handleReset = () => {
    setSearch("");
    setDomainId("");
    setPackageId("");
    setCity("");
    setGender("");
    setLanguage("");
    setMaxPrice(null);
    setMinRating(0);
    setNearMe(false);
    onApply({
      search: "",
      domainId: "",
      packageId: "",
      city: "",
      gender: "",
      language: "",
      minPrice: priceFloor,
      maxPrice: priceCeiling,
      minRating: 0,
      sortBy: "",
      nearMe: false,
    });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h3 className="text-[20px] font-semibold text-black">{t("filters")}</h3>
        {isMobile && onClose && (
          <button type="button" onClick={onClose}>
            <X className="size-5 text-muted-foreground" />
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

      {/* City / Area */}
      {/* Area list + city-per-area mapping will be supplied by the client; cities[] is used as a flat fallback for now. */}
      <div className="flex flex-col gap-2">
        <label className="text-[14px] font-medium text-black">{t("byArea")}</label>
        <div className="relative">
          <select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
          >
            <option value="">{t("all")}</option>
            {cities.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <ChevronDown className="absolute top-1/2 left-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
        </div>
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
