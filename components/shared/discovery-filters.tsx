"use client";

import { useId, useMemo, useState } from "react";
import { Search, ChevronDown, Star, X, MapPin, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { LocationPicker } from "@/components/shared/location-picker";
import { useTranslations } from "next-intl";
import { ISRAEL_CITIES } from "@/lib/constants/israel-cities";
import { citiesNear, cityCentre } from "@/lib/constants/city-coordinates";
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
  /**
   * "Reset filters". Without it, reset applies an empty set of fields; the
   * discovery page passes it to also clear what the panel doesn't show (a
   * specialty picked in the hero search) — client notes 2026-10-04, part 3.
   */
  onReset?: () => void;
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
  /**
   * "Near my location" — the position the browser reported (client notes
   * 2026-10-04 §6). Set together with `nearMe`; the search measures from it
   * instead of filtering by a city.
   */
  nearPoint?: { lat: number; lng: number } | null;
  /** 0 = the city itself only; otherwise km from the city's centre (or from `nearPoint`). */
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
  onReset,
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
  const [nearPoint, setNearPoint] = useState<{ lat: number; lng: number } | null>(
    initialValues?.nearPoint ?? null
  );
  const [isLocating, setIsLocating] = useState(false);
  const [radiusKm, setRadiusKm] = useState(initialValues?.radiusKm ?? 0);
  const tFix = useTranslations("discoveryFix");
  // The sidebar and the mobile sheet can both be mounted, so no fixed id.
  const radiusId = useId();
  const locationId = useId();
  const priceId = useId();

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
    const options = areaCities ? all.filter((c) => areaCities.includes(c)) : all;
    // A city picked in the location dialog may have no therapist yet; it
    // still has to show as the selected value.
    return city && !options.includes(city) ? [city, ...options] : options;
  }, [geoEnabled, cities, areaCities, city]);

  const handleAreaChange = (nextAreaId: string) => {
    setAreaId(nextAreaId);
    // A city outside the new area would leave the two filters matching nobody.
    const nextCities = areas.find((a) => a.id === nextAreaId)?.cities;
    if (nextCities && city && !nextCities.includes(city)) {
      setCity("");
      setRadiusKm(0);
    }
    // "Near me" is its own place; an area could exclude it.
    if (nextAreaId && nearMe) {
      setNearMe(false);
      setNearPoint(null);
      setRadiusKm(0);
    }
  };

  // The fallback when the browser can't or won't give a position: pick a city
  // by hand (the dialog also lists the nearest ones once a fix arrives).
  const [showLocationPicker, setShowLocationPicker] = useState(false);

  /** The panel's current values, with any just-made changes laid over them. */
  const currentValues = (overrides: Partial<FilterValues> = {}): FilterValues => {
    const values: FilterValues = {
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
      nearPoint,
      radiusKm,
      ...overrides,
    };
    // A radius needs something to measure from.
    const hasCentre = Boolean(values.nearMe && values.nearPoint) || Boolean(values.city);
    return { ...values, radiusKm: hasCentre ? values.radiusKm : 0 };
  };

  const applyValues = (values: FilterValues, close = true) => {
    onApply(values);
    if (close) onClose?.();
  };

  /**
   * "איתור המיקום שלי" — client notes 2026-10-04 §6. It used to open a dialog
   * with a second "locate me" button, then a list, then the patient still had
   * to press search (often off-screen) — so it read as doing nothing. Now one
   * tap asks the browser, and the list is filtered to therapists within the
   * radius of where the patient is, right away. If the browser refuses
   * (permission denied, no fix, an http page), the patient is told why and
   * gets the city list instead.
   */
  const handleNearMe = () => {
    if (nearMe) {
      // Tapping the active filter clears it.
      setNearMe(false);
      setNearPoint(null);
      setRadiusKm(0);
      applyValues(currentValues({ nearMe: false, nearPoint: null, radiusKm: 0 }), false);
      return;
    }
    if (
      typeof window === "undefined" ||
      !window.isSecureContext ||
      typeof navigator === "undefined" ||
      !navigator.geolocation
    ) {
      toast.error(tShared("geolocationUnsupported"));
      setShowLocationPicker(true);
      return;
    }

    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocating(false);
        const point = { lat: position.coords.latitude, lng: position.coords.longitude };
        const radius = radiusKm > 0 ? radiusKm : NEAR_ME_DEFAULT_RADIUS_KM;
        setNearPoint(point);
        setNearMe(true);
        setRadiusKm(radius);
        // Measured from the patient, not from a city or an area.
        setCity("");
        setAreaId("");
        // On a phone the sheet closes onto the results.
        applyValues(
          currentValues({ nearMe: true, nearPoint: point, radiusKm: radius, city: "", areaId: "" })
        );
      },
      (error) => {
        setIsLocating(false);
        toast.error(
          error.code === error.PERMISSION_DENIED ? tFix("locationDenied") : tShared("locateFailed")
        );
        setShowLocationPicker(true);
      },
      // A fix from the last few minutes is as good as a new one for "which
      // city am I near"; low accuracy answers faster and indoors.
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 5 * 60_000 }
    );
  };

  // The nearest listed city, to name the active "near me" filter.
  const nearCity = useMemo(() => (nearPoint ? citiesNear(nearPoint, 1)[0]?.name ?? "" : ""), [nearPoint]);
  // A radius can be measured from the patient's position, or from a city the
  // Maps key or the static table can place.
  const showRadius = (nearMe && nearPoint !== null) || (Boolean(city) && (geoEnabled || cityCentre(city) !== null));

  const handleApply = () => {
    applyValues(currentValues());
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
    setNearPoint(null);
    setRadiusKm(0);
    // Stays open: the patient is about to choose something else.
    if (onReset) {
      onReset();
      return;
    }
    applyValues(
      {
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
        nearPoint: null,
        radiusKm: 0,
      },
      false
    );
  };

  return (
    // A form, so Enter in the free-text field (or "Go" on a phone keyboard)
    // searches — client notes 2026-10-04 §1. Header and the apply button stay
    // put while the fields between them scroll (§6): the button used to sit at
    // the very bottom of a sticky panel taller than many screens.
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        handleApply();
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      {/* Header — reset at the top, where it's always in reach (§6) */}
      <div className="flex shrink-0 items-center justify-between gap-3 pb-4">
        <h3 className="text-[20px] font-semibold text-black">{t("filters")}</h3>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 text-[14px] text-primary hover:underline"
          >
            <RotateCcw className="size-4" aria-hidden />
            {tShared("resetFilters")}
          </button>
          {isMobile && onClose && (
            <button type="button" onClick={onClose} aria-label={tCommon("close")}>
              <X className="size-5 text-muted-foreground" aria-hidden />
            </button>
          )}
        </div>
      </div>

      <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-1 pb-4">
      {/* Free text search */}
      <div className="relative">
        {/* Icon at the reading start, padded on that same side — it was at the
            physical right with end padding, so in Hebrew it sat on the text. */}
        <Search className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
        <Input
          type="search"
          enterKeyHint="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("freeSearch")}
          aria-label={t("freeSearch")}
          className="ps-10 h-[50px]"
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
          <ChevronDown className="absolute top-1/2 end-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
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
            <ChevronDown className="absolute top-1/2 end-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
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
              // A city replaces "near me" — one place to measure from.
              if (nearMe) {
                setNearMe(false);
                setNearPoint(null);
                setRadiusKm(0);
              }
            }}
            className="w-full h-[50px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
          >
            <option value="">{t("all")}</option>
            {cityOptions.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <ChevronDown className="absolute top-1/2 end-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
        </div>
        <button
          type="button"
          onClick={handleNearMe}
          aria-pressed={nearMe}
          disabled={isLocating}
          className={`flex items-center gap-2 h-[44px] px-3 rounded-[10px] border text-[14px] transition-colors disabled:opacity-70 ${
            nearMe
              ? "border-primary bg-primary/10 text-primary"
              : "border-border-input bg-white text-black hover:bg-muted/10"
          }`}
        >
          {isLocating ? <Spinner size="sm" /> : <MapPin className="size-4" aria-hidden />}
          <span className="min-w-0 truncate">
            {isLocating
              ? tFix("locating")
              : nearMe && nearPoint
                ? nearCity
                  ? tFix("nearCity", { city: nearCity })
                  : t("nearMe")
                : tShared("locateMe")}
          </span>
        </button>
        {/* How far — from the patient's position, or from the chosen city
            (QA 2026-09-28 §4; "this city only" is the plain city filter). */}
        {showRadius && (
          <div className="relative">
            <label htmlFor={radiusId} className="sr-only">
              {tPlus("radiusLabel")}
            </label>
            <select
              id={radiusId}
              value={radiusKm}
              onChange={(e) => {
                const km = Number(e.target.value);
                setRadiusKm(km);
                // Around the patient the list follows the distance at once.
                if (nearMe && nearPoint) applyValues(currentValues({ radiusKm: km }), false);
              }}
              className="w-full h-[44px] rounded-[10px] border border-border-input bg-white px-3 pe-8 text-[14px] appearance-none"
            >
              {!(nearMe && nearPoint) && <option value={0}>{tPlus("radiusCityOnly")}</option>}
              {RADIUS_OPTIONS_KM.map((km) => (
                <option key={km} value={km}>
                  {tPlus("radiusWithin", { km })}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute top-1/2 end-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
          </div>
        )}
      </div>

      <LocationPicker
        open={showLocationPicker}
        onOpenChange={setShowLocationPicker}
        currentCity={city}
        onSelect={(picked) => {
          // A city picked by hand — the fallback when the browser gave no
          // position. Applied at once, like a position would have been.
          const radius = geoEnabled || cityCentre(picked) ? radiusKm || NEAR_ME_DEFAULT_RADIUS_KM : 0;
          setCity(picked);
          setNearMe(false);
          setNearPoint(null);
          // An area picked earlier could exclude it.
          setAreaId("");
          setRadiusKm(radius);
          applyValues(
            currentValues({ city: picked, nearMe: false, nearPoint: null, areaId: "", radiusKm: radius })
          );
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
          <ChevronDown className="absolute top-1/2 end-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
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
          <ChevronDown className="absolute top-1/2 end-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
        </div>
      </div>

      {/* Price — #24: a single handle over the real min/max on the platform */}
      <div className="flex flex-col gap-2">
        <label className="text-[14px] font-medium text-black" htmlFor={priceId}>
          {t("upTo")} ₪{maxPrice}
        </label>
        <input
          id={priceId}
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

      </div>

      {/* Apply — pinned under the scrolling fields, never off-screen (§6) */}
      <div className="shrink-0 border-t border-border pt-4">
        <Button type="submit" className="w-full h-[48px] bg-accent text-black hover:bg-accent/90">
          <Search className="size-4" aria-hidden />
          {tShared("search")}
        </Button>
      </div>
    </form>
  );
}
