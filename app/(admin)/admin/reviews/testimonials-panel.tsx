"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  fetchTestimonials,
  setTestimonialStatus,
  type AdminTestimonial,
  type TestimonialStatus,
} from "./actions";

const STATUS_TABS: { key: TestimonialStatus; labelKey: string; emptyKey: string }[] = [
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
 * The Testimonials tab on /admin/reviews — client notes 2026-09-28 §3.
 *
 * Patients' testimonials about Heali, from the end of the post-treatment
 * survey. Approved ones appear on the homepage; rejecting an approved one takes
 * it down again. Approve / reject are optimistic: the card leaves the list at
 * once and comes back with an error toast if the server refuses.
 */
export function TestimonialsPanel() {
  const t = useTranslations("sitePlus.adminTestimonials");
  const tReviews = useTranslations("admin.reviews");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<TestimonialStatus>("pending");
  const queryKey = ["admin-testimonials", status] as const;

  const { data: items = [], isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => fetchTestimonials(status),
  });

  const { mutate, variables, isPending } = useMutation({
    mutationFn: async ({ id, next }: { id: string; next: "approved" | "rejected" }) => {
      const result = await setTestimonialStatus(id, next);
      if (!result.success) throw new Error(result.error ?? t("updateFailed"));
      return result;
    },
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<AdminTestimonial[]>(queryKey);
      queryClient.setQueryData<AdminTestimonial[]>(queryKey, (old) => (old ?? []).filter((item) => item.id !== id));
      return { previous, key: queryKey };
    },
    onError: (err, _vars, context) => {
      if (context) queryClient.setQueryData(context.key, context.previous);
      toast.error(err instanceof Error ? err.message : t("updateFailed"));
    },
    onSuccess: (_result, { next }) => {
      toast.success(next === "approved" ? t("approvedToast") : t("rejectedToast"));
      // Only the list it moved into is stale; the current one is already right.
      void queryClient.invalidateQueries({ queryKey: ["admin-testimonials", next] });
    },
  });

  const busyId = isPending ? variables?.id : null;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[15px] text-muted-foreground">{t("subtitle")}</p>

      <div role="group" aria-label={t("statusFilterLabel")} className="flex w-full max-w-[420px] rounded-[10px] bg-white p-[6px]">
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
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id} className="rounded-[12px] border border-border bg-white p-5">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="text-[16px] font-medium text-black">
                    {t("shownAs", { name: item.displayName })}
                  </p>
                  <p className="text-[13px] text-[#9F9F9F]">
                    {t("submittedBy", {
                      name: item.patientName || tReviews("patientFallback"),
                      date: formatDate(item.createdAt, locale),
                    })}
                  </p>
                </div>
                <span className="rounded-full bg-[#e0ffed] px-2.5 py-1 text-[12px] text-[#0d8a27]">
                  {t("consentGiven", { date: formatDate(item.consentedAt, locale) })}
                </span>
              </div>

              <p
                lang={item.locale}
                dir="auto"
                className="mb-3 whitespace-pre-wrap rounded-[8px] bg-[#f4f7f7] p-3 text-[15px] text-foreground"
              >
                {item.body}
              </p>

              <div className="flex gap-2">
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
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
