"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ExternalRecommendationLightbox } from "@/components/shared/external-recommendation-lightbox";
import type { ExternalRecommendationStatus } from "@/lib/external-recommendations/constants";
import {
  fetchExternalRecommendations,
  setExternalRecommendationStatus,
  type AdminExternalRecommendation,
} from "./external-recommendations-actions";

const STATUS_TABS: { key: ExternalRecommendationStatus; labelKey: string; emptyKey: string }[] = [
  { key: "pending", labelKey: "tabPending", emptyKey: "emptyPending" },
  { key: "approved", labelKey: "tabApproved", emptyKey: "emptyApproved" },
  { key: "rejected", labelKey: "tabRejected", emptyKey: "emptyRejected" },
];

function formatDate(iso: string, locale: string) {
  return new Date(iso).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/**
 * The "Recommendations from elsewhere" tab on /admin/reviews — client notes
 * 2026-10-25.
 *
 * Screenshots therapists uploaded of recommendations they received outside
 * Heali. Approved ones appear on the therapist's public profile, apart from the
 * verified reviews; rejecting an approved one takes it down again. Approve /
 * reject are optimistic, like the testimonials tab next to it.
 */
export function ExternalRecommendationsPanel() {
  const t = useTranslations("adminPanel.externalRecommendations");
  const tReviews = useTranslations("admin.reviews");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<ExternalRecommendationStatus>("pending");
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const queryKey = ["admin-external-recommendations", status] as const;

  const { data: items = [], isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => fetchExternalRecommendations(status),
  });

  const { mutate, variables, isPending } = useMutation({
    mutationFn: async ({ id, next }: { id: string; next: "approved" | "rejected" }) => {
      const result = await setExternalRecommendationStatus(id, next);
      if (!result.success) throw new Error(result.error ?? t("updateFailed"));
      return result;
    },
    onMutate: async ({ id }) => {
      setLightboxIndex(null);
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<AdminExternalRecommendation[]>(queryKey);
      queryClient.setQueryData<AdminExternalRecommendation[]>(queryKey, (old) =>
        (old ?? []).filter((item) => item.id !== id)
      );
      return { previous, key: queryKey };
    },
    onError: (err, _vars, context) => {
      if (context) queryClient.setQueryData(context.key, context.previous);
      toast.error(err instanceof Error ? err.message : t("updateFailed"));
    },
    onSuccess: (_result, { next }) => {
      toast.success(next === "approved" ? t("approvedToast") : t("rejectedToast"));
      // Only the list it moved into is stale; the current one is already right.
      void queryClient.invalidateQueries({ queryKey: ["admin-external-recommendations", next] });
    },
  });

  const busyId = isPending ? variables?.id : null;
  const viewable = items.filter((item) => item.url);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[15px] text-muted-foreground">{t("subtitle")}</p>

      <div
        role="group"
        aria-label={t("statusFilterLabel")}
        className="flex w-full max-w-[420px] rounded-[10px] bg-white p-[6px]"
      >
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={status === tab.key}
            onClick={() => setStatus(tab.key)}
            className={`flex-1 rounded-[8px] py-2 text-[14px] transition-colors ${
              status === tab.key ? "bg-accent font-normal text-black" : "font-light text-black"
            }`}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : isError ? (
        <div className="flex min-h-[30vh] flex-col items-center justify-center gap-3">
          <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
          <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">
            {tReviews("retry")}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-[16px] border border-border bg-white py-16 text-center text-[15px] text-muted-foreground">
          {t(STATUS_TABS.find((tab) => tab.key === status)!.emptyKey)}
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {items.map((item) => (
            <li key={item.id} className="flex gap-3 rounded-[12px] border border-border bg-white p-3 sm:p-4">
              {/* First in DOM = visual right in RTL. */}
              <button
                type="button"
                disabled={!item.url}
                onClick={() => setLightboxIndex(viewable.findIndex((v) => v.id === item.id))}
                aria-label={t("enlarge")}
                className="relative aspect-[3/4] w-[88px] shrink-0 overflow-hidden rounded-[8px] border border-border bg-muted sm:w-[110px]"
              >
                {item.url ? (
                  // Signed URL of a private bucket; see the lightbox.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.url} alt="" loading="lazy" className="size-full object-cover object-top" />
                ) : (
                  <span className="flex size-full items-center justify-center p-1 text-center text-[12px] text-muted-foreground">
                    {t("imageUnavailable")}
                  </span>
                )}
              </button>

              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[16px] font-medium text-black">
                    {item.practitionerName || tReviews("practitionerFallback")}
                  </p>
                  <p className="text-[13px] text-[#9F9F9F]">
                    {t("uploadedOn", { date: formatDate(item.createdAt, locale) })}
                  </p>
                </div>
                <div className="mt-auto flex flex-wrap gap-2">
                  {status !== "approved" && (
                    <Button
                      onClick={() => mutate({ id: item.id, next: "approved" })}
                      disabled={busyId === item.id}
                      className="bg-accent text-black hover:bg-accent/90"
                    >
                      <Check className="me-1 size-4" aria-hidden /> {t("approve")}
                    </Button>
                  )}
                  {status !== "rejected" && (
                    <Button
                      onClick={() => mutate({ id: item.id, next: "rejected" })}
                      disabled={busyId === item.id}
                      variant="secondary"
                      className="bg-[#ffe0e2] text-destructive hover:bg-[#ffd0d3]"
                    >
                      <X className="me-1 size-4" aria-hidden /> {status === "approved" ? t("unpublish") : t("reject")}
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ExternalRecommendationLightbox images={viewable} index={lightboxIndex} onIndexChange={setLightboxIndex} />
    </div>
  );
}
