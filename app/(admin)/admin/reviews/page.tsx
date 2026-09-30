"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Star, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import {
  fetchPendingReviews,
  approveReview,
  rejectReview,
} from "./actions";
import { TestimonialsPanel } from "./testimonials-panel";

// `key` is the DB status value; `labelKey` is its translation under `admin.reviews`.
const TABS = [
  { key: "submitted" as const, labelKey: "tabPending" },
  { key: "approved" as const, labelKey: "tabApproved" },
  { key: "rejected" as const, labelKey: "tabRejected" },
];

/** BCP-47 tag for the active UI language, so dates follow the chosen locale. */
function formatDate(iso: string, locale: string) {
  return new Date(iso).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function StarRow({ rating }: { rating: number }) {
  return (
    <div className="flex items-center gap-0.5" dir="ltr">
      {[1, 2, 3, 4, 5].map((s) => (
        <Star
          key={s}
          className={`size-4 ${
            s <= rating ? "fill-[#f5c518] text-[#f5c518]" : "text-muted-foreground/30"
          }`}
        />
      ))}
      <span className="ms-2 text-[14px] text-[#666]">{rating}/5</span>
    </div>
  );
}

export default function AdminReviewsPage() {
  const t = useTranslations("admin.reviews");
  const tCommon = useTranslations("common");
  const tPlus = useTranslations("sitePlus.adminTestimonials");
  const locale = useLocale();
  const [statusFilter, setStatusFilter] =
    useState<"submitted" | "approved" | "rejected">("submitted");
  // Client notes 2026-09-28 §3 — the site testimonials get their own tab here.
  const [view, setView] = useState<"reviews" | "testimonials">("reviews");
  const [busyId, setBusyId] = useState<string | null>(null);

  const { data: reviews = [], isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-reviews", statusFilter],
    queryFn: () => fetchPendingReviews(statusFilter),
    enabled: view === "reviews",
  });

  const handleApprove = async (id: string) => {
    setBusyId(id);
    const result = await approveReview(id);
    if (result.success) {
      toast.success(t("approved"));
      void refetch();
    } else {
      toast.error(result.error ?? tCommon("error"));
    }
    setBusyId(null);
  };

  const handleReject = async (id: string) => {
    setBusyId(id);
    const result = await rejectReview(id);
    if (result.success) {
      toast.success(t("rejected"));
      void refetch();
    } else {
      toast.error(result.error ?? tCommon("error"));
    }
    setBusyId(null);
  };

  return (
    <div className="mx-auto max-w-[1100px] px-4 md:px-[50px] py-6 md:py-10">
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">
        {t("title")}
      </h1>
      <p className="text-[16px] text-muted-foreground mb-6">{t("subtitle")}</p>

      {/* Tabs */}
      <div className="flex rounded-[10px] bg-white p-[6px] mb-6 w-full max-w-[640px]">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            onClick={() => {
              setView("reviews");
              setStatusFilter(tab.key);
            }}
            className={`flex-1 py-2.5 rounded-[8px] text-[15px] transition-colors ${
              view === "reviews" && statusFilter === tab.key
                ? "bg-accent font-normal text-black"
                : "font-light text-black"
            }`}
          >
            {t(tab.labelKey)}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setView("testimonials")}
          aria-pressed={view === "testimonials"}
          className={`flex-1 py-2.5 rounded-[8px] text-[15px] transition-colors ${
            view === "testimonials" ? "bg-accent font-normal text-black" : "font-light text-black"
          }`}
        >
          {tPlus("tab")}
        </button>
      </div>

      {view === "testimonials" ? (
        <TestimonialsPanel />
      ) : isLoading ? (
        <div className="flex justify-center py-20">
          <Spinner />
        </div>
      ) : isError ? (
        <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3">
          <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
          <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
        </div>
      ) : reviews.length === 0 ? (
        <div className="rounded-[16px] border border-border bg-white py-16 text-center text-[15px] text-muted-foreground">
          {statusFilter === "submitted"
            ? t("emptyPending")
            : statusFilter === "approved"
              ? t("emptyApproved")
              : t("emptyRejected")}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {reviews.map((r) => (
            <div
              key={r.id}
              className="rounded-[12px] border border-border bg-white p-5"
            >
              <div className="flex items-start justify-between gap-4 mb-3">
                <div className="flex flex-col gap-1 min-w-0">
                  <p className="text-[16px] font-medium text-black truncate">
                    {t.rich("reviewByAbout", {
                      reviewer: r.isAnonymous
                        ? t("anonymous")
                        : r.reviewerFirstName || t("patientFallback"),
                      practitioner: r.practitionerName || t("practitionerFallback"),
                      muted: (chunks) => <span className="text-[#666]">{chunks}</span>,
                    })}
                  </p>
                  <p className="text-[13px] text-[#9F9F9F]">
                    {formatDate(r.createdAt, locale)}
                  </p>
                </div>
                <StarRow rating={r.rating} />
              </div>

              {r.comment ? (
                <p className="text-[15px] text-foreground bg-[#f4f7f7] rounded-[8px] p-3 mb-3 whitespace-pre-wrap">
                  {r.comment}
                </p>
              ) : (
                <p className="text-[14px] text-muted-foreground italic mb-3">
                  {t("noWrittenComment")}
                </p>
              )}

              <div className="flex gap-2">
                {statusFilter === "submitted" && (
                  <>
                    <Button
                      onClick={() => handleApprove(r.id)}
                      disabled={busyId === r.id}
                      className="bg-accent text-black hover:bg-accent/90"
                    >
                      <Check className="size-4 me-1" /> {t("approveAndPublish")}
                    </Button>
                    <Button
                      onClick={() => handleReject(r.id)}
                      disabled={busyId === r.id}
                      variant="secondary"
                      className="bg-[#ffe0e2] text-destructive hover:bg-[#ffd0d3]"
                    >
                      <X className="size-4 me-1" /> {t("reject")}
                    </Button>
                  </>
                )}
                {statusFilter === "approved" && (
                  <Button
                    onClick={() => handleReject(r.id)}
                    disabled={busyId === r.id}
                    variant="secondary"
                    className="bg-[#ffe0e2] text-destructive hover:bg-[#ffd0d3]"
                  >
                    <X className="size-4 me-1" /> {t("removeFromProfile")}
                  </Button>
                )}
                {statusFilter === "rejected" && (
                  <Button
                    onClick={() => handleApprove(r.id)}
                    disabled={busyId === r.id}
                    className="bg-accent text-black hover:bg-accent/90"
                  >
                    <Check className="size-4 me-1" /> {t("restoreAndApprove")}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
