"use client";

import { PractitionerCard, type PractitionerCardData } from "@/components/shared/practitioner-card";
import { useClaimPendingMatches, usePatientMatches } from "@/lib/queries/matches";
import { CARD_GRID_WITH_SIDEBAR } from "@/components/shared/page-container";

/**
 * "Recommended for you" — the patient's saved assistant matches (PRD §8.1,
 * §9.1), or, until they have taken the assistant, the next-best-rated
 * therapists as before.
 *
 * A client island so a match saved while this page is open — a guest who took
 * the assistant, signed up and landed here — replaces the fallback in place
 * through the matches cache, with no page refresh.
 */
export function RecommendedSection({
  title,
  initialMatches,
  fallback,
}: {
  title: string;
  initialMatches: PractitionerCardData[];
  fallback: PractitionerCardData[];
}) {
  const { data: matches } = usePatientMatches({ initialData: initialMatches });
  useClaimPendingMatches();

  const items = (matches && matches.length > 0 ? matches : fallback).slice(0, 3);
  if (items.length === 0) return null;

  return (
    <section>
      <h2 className="mb-5 text-[20px] font-medium text-black md:text-[22px]">{title}</h2>
      <div className={CARD_GRID_WITH_SIDEBAR}>
        {items.map((p) => (
          <PractitionerCard key={`recommended-${p.id}`} practitioner={p} />
        ))}
      </div>
    </section>
  );
}
