"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import {
  searchPractitioners,
  fetchFilterOptions,
  fetchDomainHighlights,
  type PractitionerSearchParams,
} from "@/app/(public)/discovery/actions";

export function usePractitioners(params: PractitionerSearchParams) {
  return useQuery({
    queryKey: ["practitioners", params],
    queryFn: () => searchPractitioners(params),
  });
}

export function useFilterOptions() {
  return useQuery({
    queryKey: ["filter-options"],
    queryFn: () => fetchFilterOptions(),
    staleTime: 5 * 60 * 1000, // 5 minutes
  });
}

/** Homepage treatment-type cards. Names are localised server-side, hence the locale key. */
export function useDomainHighlights() {
  const locale = useLocale();
  return useQuery({
    queryKey: ["domain-highlights", locale],
    queryFn: () => fetchDomainHighlights(),
    staleTime: 5 * 60 * 1000,
  });
}
