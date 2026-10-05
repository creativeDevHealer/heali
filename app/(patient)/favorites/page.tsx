"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { PractitionerCard } from "@/components/shared/practitioner-card";
import { EmptyState } from "@/components/shared/empty-state";
import { Spinner } from "@/components/ui/spinner";
import { fetchFavoritePractitioners } from "@/lib/mutations/favorites";
import { FAVORITES_KEY } from "@/lib/mutations/use-favorites";
import { useClaimPendingMatches, usePatientMatches } from "@/lib/queries/matches";
import { CARD_GRID, PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";

/**
 * PRD §9.1 — the patient's two lists: therapists they saved, and the ones the
 * Heali Assistant matched them with. The Matched tab used to repeat the
 * favorites; it now shows the saved assistant result.
 *
 * Hearts on both tabs go through the shared favorites cache, so unsaving a
 * card removes it from the favorites tab at once and saving a match adds it.
 */
export default function FavoritesPage() {
  const t = useTranslations("patient.favorites");
  const tPlus = useTranslations("discoveryPlus");
  const [activeTab, setActiveTab] = useState<"favorites" | "matches">("favorites");

  const favorites = useQuery({
    queryKey: FAVORITES_KEY,
    queryFn: () => fetchFavoritePractitioners(),
  });
  const matches = usePatientMatches({ enabled: activeTab === "matches" });
  // A guest who took the assistant and then signed up lands here or on home.
  useClaimPendingMatches();

  const active = activeTab === "favorites" ? favorites : matches;
  const practitioners = active.data ?? [];

  return (
    <div className="min-h-screen bg-background">
      <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
        <div className="mb-6">
          <h1 className="text-[28px] md:text-[36px] font-bold text-black">{t("title")}</h1>
          <p className="mt-1 text-[16px] text-muted-foreground">
            {activeTab === "favorites" ? t("subtitle") : tPlus("matchesSubtitle")}
          </p>
        </div>

        {/* Tab switcher */}
        <div role="tablist" className="flex rounded-[10px] bg-white p-[6px] mb-6 w-full max-w-[400px]">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "favorites"}
            onClick={() => setActiveTab("favorites")}
            className={`flex-1 py-2.5 rounded-[8px] text-[16px] transition-colors ${activeTab === "favorites" ? "bg-accent font-normal text-black" : "font-light text-black"}`}
          >
            {t("tabFavorites")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "matches"}
            onClick={() => setActiveTab("matches")}
            className={`flex-1 py-2.5 rounded-[8px] text-[16px] transition-colors ${activeTab === "matches" ? "bg-accent font-normal text-black" : "font-light text-black"}`}
          >
            {t("tabMatches")}
          </button>
        </div>

        {active.isLoading && (
          <div className="flex items-center justify-center py-20">
            <Spinner />
          </div>
        )}

        {!active.isLoading && practitioners.length > 0 && (
          <div className={CARD_GRID}>
            {practitioners.map((p) => (
              <PractitionerCard key={p.id} practitioner={p} />
            ))}
          </div>
        )}

        {!active.isLoading && practitioners.length === 0 && activeTab === "favorites" && (
          <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
        )}

        {!active.isLoading && practitioners.length === 0 && activeTab === "matches" && (
          <EmptyState
            title={tPlus("matchesEmptyTitle")}
            description={tPlus("matchesEmptyDescription")}
            action={
              <Link
                href="/questionnaire"
                className="inline-flex h-[44px] items-center justify-center rounded-[8px] bg-primary px-6 text-[16px] text-white"
              >
                {tPlus("matchesCta")}
              </Link>
            }
          />
        )}
      </div>
    </div>
  );
}
