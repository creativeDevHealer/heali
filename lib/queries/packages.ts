"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import { fetchPackageCatalogue } from "@/app/(public)/packages/actions";

/** The admin's package catalogue. Names are localised server-side, hence the locale key. */
export function usePackageCatalogue() {
  const locale = useLocale();
  return useQuery({
    queryKey: ["package-catalogue", locale],
    queryFn: () => fetchPackageCatalogue(),
    staleTime: 5 * 60 * 1000,
  });
}
