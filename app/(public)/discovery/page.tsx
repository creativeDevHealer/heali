"use client";

import { Suspense, useState, useMemo } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { SlidersHorizontal, ChevronDown, LayoutGrid, Map as MapIcon } from "lucide-react";
import { PractitionerCard } from "@/components/shared/practitioner-card";
import { DiscoveryFilters, type FilterValues } from "@/components/shared/discovery-filters";
import { PractitionerMap } from "@/components/shared/practitioner-map";
import { MapAreaChip, MapAreaControls } from "@/components/shared/map-area-controls";
import { EmptyState } from "@/components/shared/empty-state";
import type { MapBounds } from "@/lib/maps/bounds";
import { CARD_GRID_WITH_SIDEBAR, PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { usePractitioners, useFilterOptions } from "@/lib/queries/practitioners";
import { MAPS_BROWSER_KEY } from "@/lib/maps/google-maps-loader";
import { cn } from "@/lib/utils";
import { fetchPractitionerMap, type PractitionerSearchParams } from "./actions";
import { WalletPackageBanner } from "./wallet-package-banner";
import { cardFromListItem } from "@/lib/search/card-data";
import {
  DISCOVERY_PAGE_SIZE,
  discoveryQueryString,
  parseDiscoveryUrl,
  sameQuery,
  type DiscoveryView,
} from "@/lib/search/discovery-url";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";

const PractitionerMapOpen = dynamic(
  () => import("@/components/shared/practitioner-map-open").then((module) => module.PractitionerMapOpen),
  { ssr: false }
);

const SORT_OPTIONS = [
  { value: "rating", key: "sortRating" },
  { value: "price_asc", key: "sortPriceAsc" },
  { value: "price_desc", key: "sortPriceDesc" },
  { value: "newest", key: "sortNewest" },
] as const;

function DiscoveryContent() {
  const t = useTranslations("discovery");
  const tPlus = useTranslations("sitePlus.discovery");
  // Client notes 2026-10-04 (part 3) — every filter, the sort, the page and
  // list/map live in the address (lib/search/discovery-url.ts), so a filtered
  // list can be shared, and reload, back/forward or coming back from a
  // profile show the same list. Everything below is derived from the URL;
  // changing a filter writes the URL, which re-renders this with it.
  //
  // The links the site already used keep working: #4's ?search= /
  // ?domainId= / ?specialtyId= from the hero search, #18.1's ?packageId=,
  // "מימוש טיפול"'s ?walletPackageId=, and #17's ?matched=1 (the heading says
  // the list came from the questionnaire).
  const pathname = usePathname();
  const urlParams = useSearchParams();
  const query = urlParams.toString();
  const {
    params: searchParams,
    view,
    matched: isMatchedView,
  } = useMemo(() => parseDiscoveryUrl(new URLSearchParams(query)), [query]);

  // The sidebar keeps its own draft of the fields until "search". When the
  // address changes under it — back/forward, or a link to /discovery while
  // already here (the header search, a popular-search chip) — it starts again
  // from the new address; after its own "search" it keeps its state (scroll
  // position included).
  const [ownQuery, setOwnQuery] = useState<string | null>(null);
  const [seenQuery, setSeenQuery] = useState(query);
  const [filtersVersion, setFiltersVersion] = useState(0);
  // Client notes 2026-10-25 — filtering by the map. The area the visitor
  // moved the map to and hasn't searched yet (shows "search this area"), and
  // whether every move searches straight away (off by default, like Airbnb).
  // Neither is a filter, so neither is in the address.
  const [pendingArea, setPendingArea] = useState<MapBounds | null>(null);
  const [searchAsMove, setSearchAsMove] = useState(false);
  if (query !== seenQuery) {
    setSeenQuery(query);
    if (query !== ownQuery) setFiltersVersion((v) => v + 1);
    setOwnQuery(null);
    setPendingArea(null);
  }

  // What the sidebar starts from — the filters actually in force, so the
  // category a patient arrived through shows as selected, and the mobile sheet
  // (mounted afresh each time it opens) matches the list behind it.
  const appliedFilters = useMemo(() => filterValuesOf(searchParams), [searchParams]);
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  /**
   * Shows another list: a history entry (back returns to the previous one),
   * without a server round trip or a reload — Next.js picks the address up
   * from the history API and this component re-renders with it.
   */
  const showList = (
    params: PractitionerSearchParams,
    nextView: DiscoveryView = view,
    {
      replace = false,
      resetSidebar = false,
    }: {
      /** Replace the history entry instead of adding one ("search as the map moves"). */
      replace?: boolean;
      /** The sidebar's fields changed under it, so it starts again from the address. */
      resetSidebar?: boolean;
    } = {}
  ) => {
    const next = discoveryQueryString({ params, view: nextView, matched: isMatchedView });
    if (sameQuery(next, query)) return;
    // As useSearchParams will report it back, so this write is recognised.
    setOwnQuery(resetSidebar ? null : new URLSearchParams(next).toString());
    const url = next ? `${pathname}?${next}` : pathname;
    if (replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
  };
  const setView = (nextView: DiscoveryView) => showList(searchParams, nextView);

  // Client notes 2026-10-04 §6 — filtering updates in place: the previous
  // results stay on screen (dimmed) while the new ones load, instead of the
  // whole list blinking out to a spinner like a page reload.
  const { data, isLoading, isFetching, isPlaceholderData } = usePractitioners(searchParams);
  const { data: filterOptions } = useFilterOptions();
  const geoEnabled = filterOptions?.geoEnabled ?? false;
  const mapAvailable = true;
  const useGoogleMap = geoEnabled && Boolean(MAPS_BROWSER_KEY);
  const showMap = view === "map";

  // Same filters as the list, without paging — the map shows every match.
  const mapParams = useMemo(() => ({ ...searchParams, page: 1, limit: undefined }), [searchParams]);
  const { data: mapData, isLoading: isMapLoading } = useQuery({
    queryKey: ["practitioner-map", mapParams],
    queryFn: () => fetchPractitionerMap(mapParams),
    enabled: showMap,
    // Client notes 2026-10-25 — the pins stay while a moved or searched map
    // area loads, instead of the map blanking under a spinner on every move.
    placeholderData: keepPreviousData,
  });

  // PractitionerMap shows an empty state instead of a map when it has no pins,
  // no searched centre and no map area to frame.
  const googleMapBlank =
    useGoogleMap &&
    !isMapLoading &&
    (mapData?.practitioners.length ?? 0) === 0 &&
    !mapData?.centre &&
    !searchParams.bounds;

  const practitioners = data?.practitioners ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;
  const currentPage = data?.page ?? 1;

  const handleFilterApply = (filters: FilterValues) => {
    // "Near my location" measures from the browser's position (§6).
    const near = filters.nearMe && filters.nearPoint ? filters.nearPoint : null;
    // Anything the sidebar doesn't hold — the specialty from the hero search,
    // the package being redeemed, the sort — carries over.
    showList({
      ...searchParams,
      search: filters.search.trim() || undefined,
      domainId: filters.domainId || undefined,
      packageId: filters.packageId || undefined,
      areaId: filters.areaId || undefined,
      city: near ? undefined : filters.city || undefined,
      nearLat: near?.lat,
      nearLng: near?.lng,
      gender: filters.gender || undefined,
      language: filters.language || undefined,
      // The slider's floor is the cheapest price there is, so at the floor
      // it filters nothing and stays out of the address.
      minPrice: filters.minPrice > (filterOptions?.priceRange?.min ?? 0) ? filters.minPrice : undefined,
      maxPrice:
        filters.maxPrice < (filterOptions?.priceRange?.max ?? 500)
          ? filters.maxPrice
          : undefined,
      minRating: filters.minRating > 0 ? filters.minRating : undefined,
      radiusKm: (near || filters.city) && filters.radiusKm > 0 ? filters.radiusKm : undefined,
      // Client notes 2026-10-25 — the map area stays with the other filters,
      // until a city, area or "near me" is chosen: that is a new place to
      // look, and ANDing it with the old map frame would usually show nobody.
      bounds: near || filters.city || filters.areaId ? undefined : searchParams.bounds,
      page: 1,
    });
  };

  /**
   * Client notes 2026-10-25 — "search this area": the list and the map keep
   * the therapists with a clinic inside the visible map, with every other
   * filter as it was. The map frame is the place now, so it replaces the city,
   * area and "near me" (as on Airbnb, where moving the map replaces the
   * destination) — otherwise panning from Tel Aviv to Haifa would show nobody.
   */
  const handleSearchArea = (area: MapBounds, { auto = false }: { auto?: boolean } = {}) => {
    setPendingArea(null);
    const hadPlace = Boolean(searchParams.city || searchParams.areaId || searchParams.nearLat !== undefined);
    showList(
      {
        ...searchParams,
        bounds: area,
        city: undefined,
        areaId: undefined,
        nearLat: undefined,
        nearLng: undefined,
        radiusKm: undefined,
        page: 1,
      },
      view,
      // Searching as the map moves would otherwise leave a history entry per
      // drag; only the first search of a run is one.
      { replace: auto && searchParams.bounds !== undefined, resetSidebar: hadPlace }
    );
  };

  const handleUserMove = (area: MapBounds) => {
    if (searchAsMove) handleSearchArea(area, { auto: true });
    else setPendingArea(area);
  };

  const handleClearArea = () => {
    setPendingArea(null);
    showList({ ...searchParams, bounds: undefined, page: 1 });
  };

  // "Reset filters" empties the address of filters. The package being
  // redeemed stays (its banner has its own "show all"), as do the sort and
  // list/map, which aren't filters.
  const handleFilterReset = () => {
    showList({
      page: 1,
      limit: DISCOVERY_PAGE_SIZE,
      sortBy: searchParams.sortBy,
      walletPackageId: searchParams.walletPackageId,
    });
  };

  const handleSortChange = (sortBy: string) => {
    showList({
      ...searchParams,
      sortBy: sortBy as PractitionerSearchParams["sortBy"],
      page: 1,
    });
  };

  const handlePageChange = (page: number) => {
    showList({ ...searchParams, page });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="min-h-screen bg-background">
      <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
        {/* Page header */}
        <div className="mb-6 md:mb-8">
          <h1 className="text-[28px] md:text-[36px] font-bold text-black">
            {isMatchedView ? t("titleMatched") : t("titleDefault")}
          </h1>
          <p className="mt-1 text-[16px] text-muted-foreground">
            {total > 0 ? `${total} ${t("resultsFound")}` : t("subtitle")}
          </p>
        </div>

        {searchParams.walletPackageId && (
          <WalletPackageBanner
            patientPackageId={searchParams.walletPackageId}
            onClear={() => showList({ ...searchParams, walletPackageId: undefined, page: 1 })}
          />
        )}

        {/* Mobile filter toggle */}
        <div className="mb-4 flex flex-wrap items-center gap-3 lg:hidden">
          <Button
            variant="secondary"
            onClick={() => setShowMobileFilters(true)}
            className="order-1 flex items-center gap-2 border border-border bg-white"
          >
            <SlidersHorizontal className="size-4" />
            {t("filters")}
          </Button>

          {/* Sort dropdown mobile */}
          <div className="relative order-3 w-full sm:order-2 sm:min-w-[130px] sm:flex-1">
            <select
              value={searchParams.sortBy ?? "rating"}
              onChange={(e) => handleSortChange(e.target.value)}
              className="w-full h-[44px] rounded-[10px] border border-border bg-white px-3 pe-8 text-[14px] appearance-none"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{t(opt.key)}</option>
              ))}
            </select>
            <ChevronDown className="absolute top-1/2 end-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
          </div>

          {mapAvailable && (
            <ViewToggle
              view={view}
              onChange={setView}
              listLabel={tPlus("viewList")}
              mapLabel={tPlus("viewMap")}
              groupLabel={tPlus("viewToggleLabel")}
              className="order-2 ms-auto sm:order-3"
            />
          )}
        </div>

        {/* Mobile filter overlay */}
        {showMobileFilters && (
          <div className="fixed inset-0 z-50 bg-black/50 lg:hidden">
            {/* The panel scrolls its own fields; its search button stays at
                the bottom of the sheet. */}
            <div className="absolute inset-y-0 start-0 flex w-[85%] max-w-[380px] flex-col bg-white p-6">
              <DiscoveryFilters
                key={filtersVersion}
                domains={filterOptions?.domains ?? []}
                cities={filterOptions?.cities ?? []}
                areas={filterOptions?.areas ?? []}
                packages={filterOptions?.packages ?? []}
                priceRange={filterOptions?.priceRange}
                onApply={handleFilterApply}
                onReset={handleFilterReset}
                initialValues={appliedFilters}
                isMobile
                onClose={() => setShowMobileFilters(false)}
                geoEnabled={geoEnabled}
              />
            </div>
          </div>
        )}

        <div className="flex gap-8">
          {/* Main content — placed first in DOM so it sits on the RIGHT in RTL */}
          <main className="flex-1 min-w-0">
            {/* Client notes 2026-10-25 — the map-area filter, removable from
                the list as well as the map. */}
            {searchParams.bounds && (
              <div className="mb-4 flex">
                <MapAreaChip onClear={handleClearArea} />
              </div>
            )}

            {/* Desktop sort bar */}
            <div className="hidden lg:flex items-center justify-between mb-6">
              <div className="flex items-center gap-2">
                <span className="text-[14px] text-muted-foreground">{t("sortBy")}</span>
                {SORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => handleSortChange(opt.value)}
                    className={`px-3 py-1.5 rounded-full text-[14px] transition-colors ${
                      searchParams.sortBy === opt.value
                        ? "bg-primary text-white"
                        : "bg-white border border-border text-black hover:bg-muted/10"
                    }`}
                  >
                    {t(opt.key)}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[14px] text-muted-foreground">{total} {t("results")}</span>
                {mapAvailable && (
                  <ViewToggle
                    view={view}
                    onChange={setView}
                    listLabel={tPlus("viewList")}
                    mapLabel={tPlus("viewMap")}
                    groupLabel={tPlus("viewToggleLabel")}
                  />
                )}
              </div>
            </div>

            {/* QA 2026-09-28 §4 — map view: same filters, every match pinned */}
            {showMap && (
              <div className="relative">
                {useGoogleMap ? (
                  <PractitionerMap
                    practitioners={mapData?.practitioners ?? []}
                    centre={mapData?.centre ?? null}
                    radiusKm={searchParams.radiusKm}
                    isLoading={isMapLoading}
                    redeemPackageId={searchParams.walletPackageId}
                    areaBounds={searchParams.bounds ?? null}
                    onUserMove={handleUserMove}
                  />
                ) : (
                  <PractitionerMapOpen
                    practitioners={mapData?.practitioners ?? []}
                    centre={mapData?.centre ?? null}
                    radiusKm={searchParams.radiusKm}
                    isLoading={isMapLoading}
                    redeemPackageId={searchParams.walletPackageId}
                    areaBounds={searchParams.bounds ?? null}
                    onUserMove={handleUserMove}
                  />
                )}
                {/* Client notes 2026-10-25 — filtering by the map. Not over
                    the Google map's empty state, where there is no map. */}
                {!googleMapBlank && (
                  <MapAreaControls
                    pending={pendingArea !== null}
                    searchAsMove={searchAsMove}
                    onSearchArea={() => pendingArea && handleSearchArea(pendingArea)}
                    onSearchAsMoveChange={setSearchAsMove}
                  />
                )}
              </div>
            )}

            {/* Loading — the first load, or a new filter after an empty result */}
            {!showMap && (isLoading || (isPlaceholderData && isFetching && practitioners.length === 0)) && (
              <div className="flex items-center justify-center py-20">
                <Spinner />
              </div>
            )}

            {/* Results grid */}
            {!showMap && !isLoading && practitioners.length > 0 && (
              <div
                aria-busy={isFetching}
                className={cn("transition-opacity", isFetching && isPlaceholderData && "pointer-events-none opacity-60")}
              >
                <div className={CARD_GRID_WITH_SIDEBAR}>
                  {practitioners.map((p) => (
                    // Part 3 — redeeming a package: booking from a card pays
                    // with it when it covers that therapist.
                    <PractitionerCard
                      key={p.id}
                      practitioner={cardFromListItem(p)}
                      redeemPackageId={searchParams.walletPackageId}
                    />
                  ))}
                </div>

                {/* Pagination */}
                {totalPages > 1 && (
                  <div className="flex items-center justify-center gap-2 mt-10">
                    <Button
                      variant="secondary"
                      disabled={currentPage <= 1}
                      onClick={() => handlePageChange(currentPage - 1)}
                      className="bg-white border border-border"
                    >
                      {t("previous")}
                    </Button>
                    {Array.from({ length: totalPages }, (_, i) => i + 1)
                      .filter((p) => {
                        // Show first, last, current, and neighbors
                        if (p === 1 || p === totalPages) return true;
                        if (Math.abs(p - currentPage) <= 1) return true;
                        return false;
                      })
                      .map((p, i, arr) => {
                        const showEllipsis = i > 0 && p - arr[i - 1] > 1;
                        return (
                          <span key={p} className="flex items-center gap-1">
                            {showEllipsis && <span className="text-muted-foreground px-1">...</span>}
                            <button
                              onClick={() => handlePageChange(p)}
                              className={`size-[36px] rounded-full text-[14px] transition-colors ${
                                p === currentPage
                                  ? "bg-primary text-white"
                                  : "bg-white border border-border text-black hover:bg-muted/10"
                              }`}
                            >
                              {p}
                            </button>
                          </span>
                        );
                      })}
                    <Button
                      variant="secondary"
                      disabled={currentPage >= totalPages}
                      onClick={() => handlePageChange(currentPage + 1)}
                      className="bg-white border border-border"
                    >
                      {t("next")}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Empty state */}
            {!showMap && !isLoading && !(isPlaceholderData && isFetching) && practitioners.length === 0 && (
              <EmptyState
                title={t("emptyTitle")}
                description={t("emptyBody")}
              />
            )}
          </main>

          {/* Desktop sidebar filters — placed last in DOM so it sits on the LEFT in RTL */}
          <aside className="hidden lg:block w-[345px] shrink-0">
            {/* Client notes 2026-10-04 §6 — sticky, but never taller than the
                screen: the fields scroll inside and the search button stays
                visible at the bottom of the panel. */}
            <div className="sticky top-[100px] flex max-h-[calc(100dvh-120px)] flex-col rounded-[16px] border border-border bg-white p-5">
              <DiscoveryFilters
                key={filtersVersion}
                domains={filterOptions?.domains ?? []}
                cities={filterOptions?.cities ?? []}
                areas={filterOptions?.areas ?? []}
                packages={filterOptions?.packages ?? []}
                priceRange={filterOptions?.priceRange}
                onApply={handleFilterApply}
                onReset={handleFilterReset}
                initialValues={appliedFilters}
                geoEnabled={geoEnabled}
              />
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

/** List / map switch — two pressed-state buttons, shown only when the map can load. */
function ViewToggle({
  view,
  onChange,
  listLabel,
  mapLabel,
  groupLabel,
  className,
}: {
  view: "list" | "map";
  onChange: (view: "list" | "map") => void;
  listLabel: string;
  mapLabel: string;
  groupLabel: string;
  className?: string;
}) {
  const options = [
    { value: "list" as const, label: listLabel, icon: LayoutGrid },
    { value: "map" as const, label: mapLabel, icon: MapIcon },
  ];
  return (
    <div role="group" aria-label={groupLabel} className={cn("flex shrink-0 rounded-full border border-border bg-white p-1", className)}>
      {options.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          onClick={() => onChange(value)}
          className={cn(
            "flex h-[34px] items-center gap-1.5 rounded-full px-3 text-[14px] transition-colors",
            view === value ? "bg-primary text-white" : "text-black hover:bg-muted"
          )}
        >
          <Icon className="size-4" aria-hidden />
          <span className="hidden sm:inline">{label}</span>
          <span className="sr-only sm:hidden">{label}</span>
        </button>
      ))}
    </div>
  );
}

/** The sidebar's fields for the filters in force (the URL's). */
function filterValuesOf(params: PractitionerSearchParams): Partial<FilterValues> {
  const nearPoint =
    typeof params.nearLat === "number" && typeof params.nearLng === "number"
      ? { lat: params.nearLat, lng: params.nearLng }
      : null;
  return {
    search: params.search ?? "",
    domainId: params.domainId ?? "",
    packageId: params.packageId ?? "",
    areaId: params.areaId ?? "",
    city: params.city ?? "",
    gender: params.gender ?? "",
    language: params.language ?? "",
    // Left out when unset, so the slider follows the real ceiling.
    ...(params.maxPrice !== undefined ? { maxPrice: params.maxPrice } : {}),
    minRating: params.minRating ?? 0,
    nearMe: nearPoint !== null,
    nearPoint,
    radiusKm: params.radiusKm ?? 0,
  };
}

export default function DiscoveryPage() {
  // useSearchParams needs a Suspense boundary to avoid opting the whole route
  // into client-side rendering at build time.
  return (
    <Suspense fallback={null}>
      <DiscoveryContent />
    </Suspense>
  );
}
