"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { EmptyState } from "@/components/shared/empty-state";
import { MapAreaEmptyNotice } from "@/components/shared/map-area-controls";
import { Spinner } from "@/components/ui/spinner";
import { practitionerHref } from "@/lib/packages/book-with-package";
import { boundsKey, parseBoundsKey, viewportBounds, type MapBounds } from "@/lib/maps/bounds";
import { trackMapGestures, type MapGestureTracker } from "@/lib/maps/map-gestures";
import type { PractitionerMapItem } from "@/app/(public)/discovery/actions";

/**
 * The OpenStreetMap map view — what runs without the Google browser key (the
 * local/dev default).
 *
 * Client notes 2026-10-25 — filtering by the map: the map is created once and
 * only its pins are redrawn when the results change, so the visitor's view
 * survives a "search this area". Moves the visitor makes are reported through
 * `onUserMove`; an active map-area filter frames that area instead of the pins,
 * except when it is the view the visitor just searched.
 */
export function PractitionerMapOpen({
  practitioners,
  centre,
  radiusKm,
  isLoading,
  redeemPackageId,
  areaBounds = null,
  onUserMove,
}: {
  practitioners: PractitionerMapItem[];
  centre: { lat: number; lng: number } | null;
  radiusKm?: number;
  isLoading: boolean;
  redeemPackageId?: string | null;
  /** The map-area filter in force, if any. */
  areaBounds?: MapBounds | null;
  /** The visible area after the visitor panned or zoomed. */
  onUserMove?: (bounds: MapBounds) => void;
}) {
  const t = useTranslations("sitePlus.map");
  const tCard = useTranslations("practitionerCard");
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const trackerRef = useRef<MapGestureTracker | null>(null);
  // The area the current view stands for — the one the visitor last moved to,
  // or the filter's area the map last framed.
  const viewKeyRef = useRef<string | null>(null);
  const onUserMoveRef = useRef(onUserMove);
  useEffect(() => {
    onUserMoveRef.current = onUserMove;
  }, [onUserMove]);

  const areaKey = areaBounds ? boundsKey(areaBounds) : null;

  // The map itself, once. Declared before the pins' effect so it exists when
  // that one first runs.
  useEffect(() => {
    if (!container.current) return;
    const map = L.map(container.current, { scrollWheelZoom: false, zoomControl: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);

    // `moveend` follows every settled move, the map's own framing included;
    // the tracker says which were the visitor's.
    const tracker = trackMapGestures(container.current);
    trackerRef.current = tracker;
    map.on("moveend", () => {
      if (!tracker.consume(map.getZoom())) return;
      const visible = map.getBounds();
      const area = viewportBounds({
        south: visible.getSouth(),
        west: visible.getWest(),
        north: visible.getNorth(),
        east: visible.getEast(),
      });
      viewKeyRef.current = boundsKey(area);
      onUserMoveRef.current?.(area);
    });

    mapRef.current = map;
    return () => {
      tracker.dispose();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      trackerRef.current = null;
      viewKeyRef.current = null;
    };
  }, []);

  // Pins, the radius circle and the framing follow the results.
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    const groups = new Map<string, { lat: number; lng: number; approximate: boolean; items: PractitionerMapItem[] }>();
    for (const practitioner of practitioners) {
      for (const point of practitioner.points) {
        const key = `${point.lat.toFixed(5)},${point.lng.toFixed(5)}`;
        const group = groups.get(key) ?? { lat: point.lat, lng: point.lng, approximate: point.approximate, items: [] };
        if (!group.items.some((item) => item.id === practitioner.id)) group.items.push(practitioner);
        groups.set(key, group);
      }
    }

    const bounds: L.LatLngExpression[] = [];
    for (const group of groups.values()) {
      const count = group.items.length;
      const icon = L.divIcon({
        className: "",
        html: `<span class="flex size-9 items-center justify-center rounded-full border-2 border-white bg-primary text-sm font-semibold text-white shadow-lg ${group.approximate ? "opacity-75" : ""}">${count > 1 ? count : ""}</span>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
      });
      const marker = L.marker([group.lat, group.lng], { icon, title: group.items.map((item) => item.name).join(", ") }).addTo(layer);
      const popup = document.createElement("div");
      popup.dir = "auto";
      popup.className = "min-w-[210px] max-h-[240px] overflow-y-auto text-start";
      if (group.approximate) {
        const approx = document.createElement("p");
        approx.className = "mb-2 text-xs text-muted-foreground";
        approx.textContent = t("approximate");
        popup.append(approx);
      }
      for (const item of group.items) {
        const row = document.createElement("div");
        row.className = "border-b border-border py-2 last:border-0";
        const name = document.createElement("strong");
        name.className = "block text-sm";
        name.textContent = item.name;
        const detail = document.createElement("p");
        detail.className = "text-xs";
        detail.textContent = [item.domainNames[0], item.city, `${item.price} ₪`].filter(Boolean).join(" · ");
        const link = document.createElement("a");
        link.className = "mt-1 inline-block text-xs font-medium text-primary underline";
        link.href = practitionerHref(item.id, redeemPackageId);
        link.textContent = tCard("viewProfile");
        row.append(name, detail, link);
        popup.append(row);
      }
      marker.bindPopup(popup, { maxWidth: 280 });
      bounds.push([group.lat, group.lng]);
    }

    if (centre && radiusKm) L.circle([centre.lat, centre.lng], {
      radius: radiusKm * 1000, color: "#21544e", weight: 1, fillColor: "#7de4a8", fillOpacity: 0.12,
    }).addTo(layer);

    // The visitor's own searched view stays put; the results inside it change.
    if (areaKey && areaKey === viewKeyRef.current) return;
    trackerRef.current?.reset();
    // A map-area filter (from the address — a shared link, back/forward)
    // frames its area rather than the pins inside it.
    const area = parseBoundsKey(areaKey);
    if (area) {
      map.fitBounds([[area.south, area.west], [area.north, area.east]]);
      viewKeyRef.current = areaKey;
      return;
    }
    viewKeyRef.current = null;
    if (bounds.length > 1) map.fitBounds(L.latLngBounds(bounds), { padding: [32, 32], maxZoom: 12 });
    else if (bounds.length === 1) map.setView(bounds[0], 12);
    else if (centre) map.setView([centre.lat, centre.lng], 11);
    else map.setView([31.6, 34.9], 7);
  }, [practitioners, centre, radiusKm, redeemPackageId, areaKey, t, tCard]);

  const isEmpty = !isLoading && practitioners.length === 0;

  return (
    // `isolate` keeps Leaflet's panes (z-index up to 1000) below the page's
    // controls drawn over the map ("search this area").
    <div className="relative isolate h-[70dvh] min-h-[420px] w-full overflow-hidden rounded-[8px] border border-border bg-[#eef2f2] lg:h-[640px]">
      <div ref={container} className="absolute inset-0 z-0" role="region" aria-label={t("regionLabel")} />
      {isLoading && <div className="absolute inset-0 z-[500] flex items-center justify-center bg-white/60"><Spinner /></div>}
      {/* At the bottom, clear of the controls at the top of the map. */}
      {isEmpty && areaKey && <MapAreaEmptyNotice />}
      {isEmpty && !areaKey && <div className="absolute inset-x-4 bottom-8 z-[500] bg-white p-3 shadow"><EmptyState title={t("emptyTitle")} description={t("emptyBody")} className="py-4" /></div>}
    </div>
  );
}
