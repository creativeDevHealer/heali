"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import { MapPin, Star } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shared/empty-state";
import { initialsOf } from "@/lib/utils/names";
import {
  MAPS_MAP_ID,
  loadGoogleMaps,
  onMapsAuthFailure,
  type GoogleAdvancedMarker,
  type GoogleCircle,
  type GoogleInfoWindow,
  type GoogleMap,
  type GoogleMapsApi,
} from "@/lib/maps/google-maps-loader";
import type { PractitionerMapItem } from "@/app/(public)/discovery/actions";
import { practitionerHref } from "@/lib/packages/book-with-package";

/** Everyone whose clinic is at the same spot shares one pin. */
interface MarkerGroup {
  key: string;
  lat: number;
  lng: number;
  approximate: boolean;
  practitioners: PractitionerMapItem[];
}

function groupByLocation(practitioners: PractitionerMapItem[]): MarkerGroup[] {
  const groups = new Map<string, MarkerGroup>();
  for (const practitioner of practitioners) {
    for (const point of practitioner.points) {
      // ~1 m — only truly identical spots (a shared city centre, one building).
      const key = `${point.lat.toFixed(5)},${point.lng.toFixed(5)}`;
      const group = groups.get(key) ?? {
        key,
        lat: point.lat,
        lng: point.lng,
        approximate: point.approximate,
        practitioners: [],
      };
      if (!group.practitioners.some((p) => p.id === practitioner.id)) group.practitioners.push(practitioner);
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

function markerElement(count: number, approximate: boolean): HTMLElement {
  const el = document.createElement("div");
  el.className = [
    "flex items-center justify-center rounded-full border-2 border-white text-[13px] font-semibold text-white shadow-lg",
    count > 1 ? "size-9" : "size-7",
    approximate ? "bg-primary/75" : "bg-primary",
  ].join(" ");
  el.textContent = count > 1 ? String(count) : "";
  return el;
}

/**
 * The discovery map view — QA 2026-09-28 §4: therapists' clinics as pins, a
 * card popup per pin.
 *
 * Pins are grouped by exact position, so several therapists placed at the same
 * city centre open one popup listing all of them instead of stacking
 * unclickable pins. A pin placed by city (no exact address on file) is drawn
 * lighter and its popup says so.
 *
 * The popup is a Google InfoWindow whose content is rendered by React through a
 * portal, so it uses the same translations, links and image handling as the
 * rest of the page. Markers are keyboard-focusable (gmpClickable) and titled
 * with the therapists' names.
 *
 * There is no default viewport: the map frames the pins, or the searched city's
 * centre when there are none, and shows an empty state when it has neither.
 */
export function PractitionerMap({
  practitioners,
  centre,
  radiusKm,
  isLoading,
  redeemPackageId,
}: {
  practitioners: PractitionerMapItem[];
  centre: { lat: number; lng: number } | null;
  radiusKm?: number;
  isLoading: boolean;
  /** A package being redeemed — the profile links carry it (lib/packages/book-with-package.ts). */
  redeemPackageId?: string | null;
}) {
  const t = useTranslations("sitePlus.map");
  const locale = useLocale();
  const containerRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<GoogleMapsApi | null>(null);
  const mapRef = useRef<GoogleMap | null>(null);
  const infoWindowRef = useRef<GoogleInfoWindow | null>(null);
  const markersRef = useRef(new Map<string, GoogleAdvancedMarker>());
  const circleRef = useRef<GoogleCircle | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // The InfoWindow's content node; React renders the popup into it.
  const [popupNode] = useState(() => (typeof document === "undefined" ? null : document.createElement("div")));

  const groups = useMemo(() => groupByLocation(practitioners), [practitioners]);
  const hasSomethingToShow = groups.length > 0 || centre !== null;
  const selected = groups.find((g) => g.key === selectedKey) ?? null;

  // Load the API and create the map once there is somewhere to point it.
  useEffect(() => {
    if (!hasSomethingToShow || mapRef.current) return;
    let cancelled = false;
    const stopListening = onMapsAuthFailure(() => setStatus("error"));

    (async () => {
      try {
        const api = await loadGoogleMaps(locale);
        const [{ Map: GoogleMapConstructor, InfoWindow }] = await Promise.all([
          api.importLibrary("maps"),
          api.importLibrary("marker"),
        ]);
        if (cancelled || !containerRef.current) return;
        apiRef.current = api;
        mapRef.current = new GoogleMapConstructor(containerRef.current, {
          mapId: MAPS_MAP_ID,
          streetViewControl: false,
          mapTypeControl: false,
          fullscreenControl: true,
          clickableIcons: false,
          gestureHandling: "cooperative",
        });
        const infoWindow = new InfoWindow({ ariaLabel: t("popupLabel") });
        infoWindow.addListener("closeclick", () => setSelectedKey(null));
        infoWindowRef.current = infoWindow;
        setStatus("ready");
      } catch (err) {
        console.error("[practitioner-map]", err);
        if (!cancelled) setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      stopListening();
    };
  }, [hasSomethingToShow, locale, t]);

  // Pins, the radius circle and the framing follow the results.
  useEffect(() => {
    const api = apiRef.current;
    const map = mapRef.current;
    if (status !== "ready" || !api || !map) return;
    let cancelled = false;

    (async () => {
      const [{ AdvancedMarkerElement }, { LatLngBounds }, { Circle }] = await Promise.all([
        api.importLibrary("marker"),
        api.importLibrary("core"),
        api.importLibrary("maps"),
      ]);
      if (cancelled) return;

      for (const marker of markersRef.current.values()) marker.map = null;
      markersRef.current.clear();
      circleRef.current?.setMap(null);
      circleRef.current = null;
      infoWindowRef.current?.close();
      // The pin it was anchored to is gone; clicking it again must reopen.
      setSelectedKey(null);

      const bounds = new LatLngBounds();
      for (const group of groups) {
        const marker = new AdvancedMarkerElement({
          map,
          position: { lat: group.lat, lng: group.lng },
          content: markerElement(group.practitioners.length, group.approximate),
          title: group.practitioners.map((p) => p.name).join(", "),
          gmpClickable: true,
        });
        marker.addListener("click", () => setSelectedKey(group.key));
        markersRef.current.set(group.key, marker);
        bounds.extend({ lat: group.lat, lng: group.lng });
      }

      if (centre && radiusKm) {
        circleRef.current = new Circle({
          map,
          center: centre,
          radius: radiusKm * 1000,
          strokeColor: "#21544e",
          strokeOpacity: 0.6,
          strokeWeight: 1,
          fillColor: "#7de4a8",
          fillOpacity: 0.12,
          clickable: false,
        });
      }

      if (groups.length > 1) {
        map.fitBounds(bounds, 48);
      } else {
        const only = groups[0] ?? (centre ? { lat: centre.lat, lng: centre.lng } : null);
        if (only) {
          map.setCenter({ lat: only.lat, lng: only.lng });
          map.setZoom(radiusKm && radiusKm >= 20 ? 10 : 12);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [status, groups, centre, radiusKm]);

  // Open the popup on the chosen pin.
  useEffect(() => {
    const infoWindow = infoWindowRef.current;
    const map = mapRef.current;
    if (!infoWindow || !map) return;
    const marker = selectedKey ? markersRef.current.get(selectedKey) : undefined;
    if (!marker || !popupNode) {
      infoWindow.close();
      return;
    }
    infoWindow.setContent(popupNode);
    infoWindow.open({ map, anchor: marker });
  }, [selectedKey, popupNode]);

  const isEmpty = !isLoading && !hasSomethingToShow;

  return (
    <div className="relative h-[70vh] min-h-[420px] w-full overflow-hidden rounded-[16px] border border-border bg-[#eef2f2] lg:h-[640px]">
      {/* Stays mounted even while empty: the map instance is bound to this
          element, and a remounted element would leave it drawing nowhere. */}
      <div
        ref={containerRef}
        className="absolute inset-0"
        role="region"
        aria-label={t("regionLabel")}
      />
      {isEmpty && (
        <div className="absolute inset-0 flex items-center justify-center bg-white">
          <EmptyState title={t("emptyTitle")} description={t("emptyBody")} />
        </div>
      )}
      {!isEmpty && (status === "loading" || isLoading) && status !== "error" && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/60">
          <Spinner />
        </div>
      )}
      {status === "error" && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
          <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
        </div>
      )}
      {selected &&
        popupNode &&
        createPortal(<MapPopup group={selected} redeemPackageId={redeemPackageId} />, popupNode)}
    </div>
  );
}

function MapPopup({ group, redeemPackageId }: { group: MarkerGroup; redeemPackageId?: string | null }) {
  const t = useTranslations("sitePlus.map");
  const tCard = useTranslations("practitionerCard");
  const locale = useLocale();

  return (
    // Google's map container sets its own direction, so the page's is restated.
    <div
      dir={locale === "en" ? "ltr" : "rtl"}
      className="flex max-h-[280px] w-[260px] flex-col gap-3 overflow-y-auto font-sans"
    >
      {group.approximate && (
        <p className="flex items-center gap-1 text-[12px] text-muted-foreground">
          <MapPin className="size-3.5 shrink-0" aria-hidden />
          {t("approximate")}
        </p>
      )}
      {group.practitioners.map((p) => (
        <div key={p.id} className="flex items-start gap-3">
          <div className="relative size-12 shrink-0 overflow-hidden rounded-full bg-primary/10">
            {p.image ? (
              <Image src={p.image} alt="" fill sizes="48px" className="object-cover" />
            ) : (
              <span aria-hidden className="flex size-full items-center justify-center text-[16px] font-semibold text-primary">
                {initialsOf(p.name)}
              </span>
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-[15px] font-semibold text-black">{p.name}</span>
            {p.domainNames[0] && <span className="truncate text-[13px] text-[#666]">{p.domainNames[0]}</span>}
            <span className="flex items-center gap-1 text-[13px] text-black">
              <Star className="size-3.5 fill-[#f5a623] text-[#f5a623]" aria-hidden />
              {p.rating} · {t("reviewsCount", { count: p.reviews })}
            </span>
            <span className="text-[13px] text-black">
              {tCard("pricePerTreatment")} {p.price}₪
              {p.city ? ` · ${p.city}` : ""}
            </span>
            <Link
              href={practitionerHref(p.id, redeemPackageId)}
              className="mt-1 text-[13px] font-medium text-primary underline underline-offset-2"
            >
              {tCard("viewProfile")}
            </Link>
          </div>
        </div>
      ))}
    </div>
  );
}
