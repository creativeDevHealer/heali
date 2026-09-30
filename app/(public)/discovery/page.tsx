"use client";

import { Suspense, useState, useCallback, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { SlidersHorizontal, ChevronDown, LayoutGrid, Map as MapIcon } from "lucide-react";
import { PractitionerCard, type PractitionerCardData } from "@/components/shared/practitioner-card";
import { DiscoveryFilters, type FilterValues } from "@/components/shared/discovery-filters";
import { PractitionerMap } from "@/components/shared/practitioner-map";
import { EmptyState } from "@/components/shared/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { usePractitioners, useFilterOptions } from "@/lib/queries/practitioners";
import { MAPS_BROWSER_KEY } from "@/lib/maps/google-maps-loader";
import { cn } from "@/lib/utils";
import { fetchPractitionerMap, type PractitionerSearchParams } from "./actions";
import { useTranslations } from "next-intl";

const SORT_OPTIONS = [
  { value: "rating", key: "sortRating" },
  { value: "price_asc", key: "sortPriceAsc" },
  { value: "price_desc", key: "sortPriceDesc" },
  { value: "newest", key: "sortNewest" },
] as const;

function DiscoveryContent() {
  const t = useTranslations("discovery");
  const tPlus = useTranslations("sitePlus.discovery");
  // #17 — the same list serves two entry points, so the heading has to say
  // which one you came through. `?matched=1` is set by the questionnaire
  // results link; arriving from the nav leaves it off.
  const urlParams = useSearchParams();
  const isMatchedView = urlParams.get("matched") === "1";
  // #4 — the hero search bar hands over either a free-text term or, when the
  // patient picked an autocomplete suggestion, the exact taxonomy id it stands
  // for. The id is the better filter, so it's used when present.
  // `category` and `domain` are older links that carried a name instead of an
  // id; they are read as free text so a bookmarked link still filters.
  const initialSearch =
    urlParams.get("search") ?? urlParams.get("category") ?? urlParams.get("domain") ?? undefined;
  const initialDomainId = urlParams.get("domainId") ?? undefined;
  const initialSpecialtyId = urlParams.get("specialtyId") ?? undefined;
  // #18.1 — a package page can link straight into its own therapists.
  const initialPackageId = urlParams.get("packageId") ?? undefined;

  const [searchParams, setSearchParams] = useState<PractitionerSearchParams>({
    page: 1,
    limit: 12,
    sortBy: "rating",
    search: initialSearch,
    domainId: initialDomainId,
    specialtyId: initialSpecialtyId,
    packageId: initialPackageId,
  });
  // The sidebar starts from whatever the link filtered by, so the category a
  // patient arrived through shows as selected — and applying another filter
  // keeps it instead of silently dropping it.
  const initialFilterValues = {
    search: initialSearch,
    domainId: initialDomainId,
    packageId: initialPackageId,
  };
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  // QA 2026-09-28 §4 — list or map. The map needs the server key (geocoding)
  // and the browser key (the Maps JS API); without both the toggle never shows.
  const [view, setView] = useState<"list" | "map">("list");

  const { data, isLoading } = usePractitioners(searchParams);
  const { data: filterOptions } = useFilterOptions();
  const geoEnabled = filterOptions?.geoEnabled ?? false;
  const mapAvailable = geoEnabled && Boolean(MAPS_BROWSER_KEY);
  const showMap = mapAvailable && view === "map";

  // Same filters as the list, without paging — the map shows every match.
  const mapParams = useMemo(() => ({ ...searchParams, page: 1, limit: undefined }), [searchParams]);
  const { data: mapData, isLoading: isMapLoading } = useQuery({
    queryKey: ["practitioner-map", mapParams],
    queryFn: () => fetchPractitionerMap(mapParams),
    enabled: showMap,
  });

  const practitioners = data?.practitioners ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;
  const currentPage = data?.page ?? 1;

  const handleFilterApply = useCallback((filters: FilterValues) => {
    setSearchParams((prev) => ({
      ...prev,
      search: filters.search || undefined,
      domainId: filters.domainId || undefined,
      packageId: filters.packageId || undefined,
      areaId: filters.areaId || undefined,
      city: filters.city || undefined,
      gender: filters.gender || undefined,
      language: filters.language || undefined,
      minPrice: filters.minPrice > 0 ? filters.minPrice : undefined,
      maxPrice:
        filters.maxPrice < (filterOptions?.priceRange?.max ?? 500)
          ? filters.maxPrice
          : undefined,
      minRating: filters.minRating > 0 ? filters.minRating : undefined,
      radiusKm: filters.city && filters.radiusKm > 0 ? filters.radiusKm : undefined,
      page: 1,
    }));
  }, [filterOptions?.priceRange?.max]);

  const handleSortChange = (sortBy: string) => {
    setSearchParams((prev) => ({
      ...prev,
      sortBy: sortBy as PractitionerSearchParams["sortBy"],
      page: 1,
    }));
  };

  const handlePageChange = (page: number) => {
    setSearchParams((prev) => ({ ...prev, page }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const mapToCardData = (p: typeof practitioners[0]): PractitionerCardData => ({
    id: p.id,
    name: p.name,
    domain: p.domainNames[0] ?? "",
    price: p.price,
    city: p.city,
    rating: p.rating,
    reviews: p.reviews,
    availability: p.availability,
    isRecommended: p.isRecommended,
    isSpa: p.isSpa,
    bio: p.bio,
    image: p.image,
  });

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-[1440px] px-4 md:px-[30px] py-6 md:py-10">
        {/* Page header */}
        <div className="mb-6 md:mb-8">
          <h1 className="text-[28px] md:text-[36px] font-bold text-black">
            {isMatchedView ? t("titleMatched") : t("titleDefault")}
          </h1>
          <p className="mt-1 text-[16px] text-muted-foreground">
            {total > 0 ? `${total} ${t("resultsFound")}` : t("subtitle")}
          </p>
        </div>

        {/* Mobile filter toggle */}
        <div className="lg:hidden mb-4 flex items-center gap-3">
          <Button
            variant="secondary"
            onClick={() => setShowMobileFilters(true)}
            className="flex items-center gap-2 bg-white border border-border"
          >
            <SlidersHorizontal className="size-4" />
            {t("filters")}
          </Button>

          {/* Sort dropdown mobile */}
          <div className="relative flex-1">
            <select
              value={searchParams.sortBy ?? "rating"}
              onChange={(e) => handleSortChange(e.target.value)}
              className="w-full h-[44px] rounded-[10px] border border-border bg-white px-3 pe-8 text-[14px] appearance-none"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{t(opt.key)}</option>
              ))}
            </select>
            <ChevronDown className="absolute top-1/2 left-3 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
          </div>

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

        {/* Mobile filter overlay */}
        {showMobileFilters && (
          <div className="fixed inset-0 z-50 bg-black/50 lg:hidden">
            <div className="absolute inset-y-0 right-0 w-[85%] max-w-[380px] bg-white p-6 overflow-y-auto">
              <DiscoveryFilters
                domains={filterOptions?.domains ?? []}
                cities={filterOptions?.cities ?? []}
                areas={filterOptions?.areas ?? []}
                packages={filterOptions?.packages ?? []}
                priceRange={filterOptions?.priceRange}
                onApply={handleFilterApply}
                initialValues={initialFilterValues}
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
              <PractitionerMap
                practitioners={mapData?.practitioners ?? []}
                centre={mapData?.centre ?? null}
                radiusKm={searchParams.radiusKm}
                isLoading={isMapLoading}
              />
            )}

            {/* Loading */}
            {!showMap && isLoading && (
              <div className="flex items-center justify-center py-20">
                <Spinner />
              </div>
            )}

            {/* Results grid */}
            {!showMap && !isLoading && practitioners.length > 0 && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-6">
                  {practitioners.map((p) => (
                    <PractitionerCard key={p.id} practitioner={mapToCardData(p)} />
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
              </>
            )}

            {/* Empty state */}
            {!showMap && !isLoading && practitioners.length === 0 && (
              <EmptyState
                title={t("emptyTitle")}
                description={t("emptyBody")}
              />
            )}
          </main>

          {/* Desktop sidebar filters — placed last in DOM so it sits on the LEFT in RTL */}
          <aside className="hidden lg:block w-[345px] shrink-0">
            <div className="sticky top-[100px] rounded-[16px] border border-border bg-white p-5">
              <DiscoveryFilters
                domains={filterOptions?.domains ?? []}
                cities={filterOptions?.cities ?? []}
                areas={filterOptions?.areas ?? []}
                packages={filterOptions?.packages ?? []}
                priceRange={filterOptions?.priceRange}
                onApply={handleFilterApply}
                initialValues={initialFilterValues}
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
}: {
  view: "list" | "map";
  onChange: (view: "list" | "map") => void;
  listLabel: string;
  mapLabel: string;
  groupLabel: string;
}) {
  const options = [
    { value: "list" as const, label: listLabel, icon: LayoutGrid },
    { value: "map" as const, label: mapLabel, icon: MapIcon },
  ];
  return (
    <div role="group" aria-label={groupLabel} className="flex shrink-0 rounded-full border border-border bg-white p-1">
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

export default function DiscoveryPage() {
  // useSearchParams needs a Suspense boundary to avoid opting the whole route
  // into client-side rendering at build time.
  return (
    <Suspense fallback={null}>
      <DiscoveryContent />
    </Suspense>
  );
}
