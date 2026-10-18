"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { EmptyState } from "@/components/shared/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { practitionerHref } from "@/lib/packages/book-with-package";
import type { PractitionerMapItem } from "@/app/(public)/discovery/actions";

export function PractitionerMapOpen({ practitioners, centre, radiusKm, isLoading, redeemPackageId }: {
  practitioners: PractitionerMapItem[];
  centre: { lat: number; lng: number } | null;
  radiusKm?: number;
  isLoading: boolean;
  redeemPackageId?: string | null;
}) {
  const t = useTranslations("sitePlus.map");
  const tCard = useTranslations("practitionerCard");
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!container.current) return;
    const map = L.map(container.current, { scrollWheelZoom: false, zoomControl: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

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
      const marker = L.marker([group.lat, group.lng], { icon, title: group.items.map((item) => item.name).join(", ") }).addTo(map);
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
    }).addTo(map);
    if (bounds.length > 1) map.fitBounds(L.latLngBounds(bounds), { padding: [32, 32], maxZoom: 12 });
    else if (bounds.length === 1) map.setView(bounds[0], 12);
    else if (centre) map.setView([centre.lat, centre.lng], 11);
    else map.setView([31.6, 34.9], 7);
    return () => { map.remove(); };
  }, [practitioners, centre, radiusKm, redeemPackageId, t, tCard]);

  return (
    <div className="relative h-[70dvh] min-h-[420px] w-full overflow-hidden rounded-[8px] border border-border bg-[#eef2f2] lg:h-[640px]">
      <div ref={container} className="absolute inset-0 z-0" role="region" aria-label={t("regionLabel")} />
      {isLoading && <div className="absolute inset-0 z-[500] flex items-center justify-center bg-white/60"><Spinner /></div>}
      {!isLoading && practitioners.length === 0 && <div className="absolute inset-x-4 top-4 z-[500] bg-white p-3 shadow"><EmptyState title={t("emptyTitle")} description={t("emptyBody")} /></div>}
    </div>
  );
}
