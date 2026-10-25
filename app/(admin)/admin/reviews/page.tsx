"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Star, Check, X, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import {
  fetchPendingReviews,
  approveReview,
  rejectReview,
  removeReview,
  updateReviewComment,
  type PendingReview,
} from "./actions";
import { TestimonialsPanel } from "./testimonials-panel";
import { ExternalRecommendationsPanel } from "./external-recommendations-panel";

type ReviewStatus = PendingReview["status"];

// `key` is the DB status value; the label is under `admin.reviews`, except the
// Removed tab's, which arrived later (`contentPlus.reviews`).
const TABS: { key: ReviewStatus; labelKey: string; plus?: boolean }[] = [
  { key: "submitted", labelKey: "tabPending" },
  { key: "approved", labelKey: "tabApproved" },
  { key: "rejected", labelKey: "tabRejected" },
  // PRD §8.5 — a published review taken down is 'removed', not 'rejected'.
  { key: "removed", labelKey: "tabRemoved", plus: true },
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
  const tReviews = useTranslations("contentPlus.reviews");
  const tExternal = useTranslations("adminPanel.externalRecommendations");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<ReviewStatus>("submitted");
  // Client notes 2026-09-28 §3 — the site testimonials get their own tab here.
  // Client notes 2026-10-25 — therapists' screenshots of recommendations from
  // elsewhere are moderated in a tab of their own too.
  const [view, setView] = useState<"reviews" | "testimonials" | "external">("reviews");
  // The review whose comment is open for editing, and the draft text.
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);

  const queryKey = ["admin-reviews", statusFilter] as const;
  const { data: reviews = [], isLoading, isError, refetch } = useQuery({
    queryKey,
    queryFn: () => fetchPendingReviews(statusFilter),
    enabled: view === "reviews",
  });

  /** Snapshot the open tab and apply `patch` to it; the context rolls it back. */
  const patchList = async (patch: (list: PendingReview[]) => PendingReview[]) => {
    await queryClient.cancelQueries({ queryKey });
    const previous = queryClient.getQueryData<PendingReview[]>(queryKey);
    queryClient.setQueryData<PendingReview[]>(queryKey, (old) => patch(old ?? []));
    return { previous, key: queryKey };
  };

  // Approve / reject / remove all move the review to another tab: it leaves this
  // list at once and comes back with an error toast if the server refuses.
  const { mutate: moderate, isPending: isModerating, variables: moderating } = useMutation({
    mutationFn: async ({ id, next }: { id: string; next: Exclude<ReviewStatus, "submitted"> }) => {
      const result =
        next === "approved" ? await approveReview(id) : next === "rejected" ? await rejectReview(id) : await removeReview(id);
      if (!result.success) throw new Error(result.error ?? tCommon("error"));
      return result;
    },
    onMutate: ({ id }) => patchList((list) => list.filter((r) => r.id !== id)),
    onError: (err, _vars, ctx) => {
      if (ctx) queryClient.setQueryData(ctx.key, ctx.previous);
      toast.error(err instanceof Error ? err.message : tCommon("error"));
    },
    onSuccess: (_result, { next }) => {
      toast.success(next === "approved" ? t("approved") : next === "rejected" ? t("rejected") : tReviews("removedToast"));
      // Only the tab it moved into is stale; this one is already right.
      void queryClient.invalidateQueries({ queryKey: ["admin-reviews", next] });
    },
  });

  const { mutate: saveComment, isPending: isSavingComment } = useMutation({
    mutationFn: async ({ id, text }: { id: string; text: string }) => {
      const result = await updateReviewComment(id, text);
      if (!result.success) throw new Error(result.error ?? tCommon("error"));
      return result;
    },
    onMutate: ({ id, text }) => {
      setEditing(null);
      return patchList((list) => list.map((r) => (r.id === id ? { ...r, comment: text.trim() } : r)));
    },
    onError: (err, vars, ctx) => {
      if (ctx) queryClient.setQueryData(ctx.key, ctx.previous);
      // Reopen the editor with what was typed, so nothing is lost.
      setEditing({ id: vars.id, text: vars.text });
      toast.error(err instanceof Error ? err.message : tCommon("error"));
    },
    onSuccess: () => toast.success(tReviews("commentSaved")),
  });

  const busyId = isModerating ? moderating?.id : null;
  const handleApprove = (id: string) => moderate({ id, next: "approved" });
  const handleReject = (id: string) => moderate({ id, next: "rejected" });
  const handleRemove = (id: string) => moderate({ id, next: "removed" });

  return (
    <div className="mx-auto max-w-[1100px] px-4 md:px-[50px] py-6 md:py-10">
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">
        {t("title")}
      </h1>
      <p className="text-[16px] text-muted-foreground mb-6">{t("subtitle")}</p>

      {/* Tabs */}
      <div className="flex rounded-[10px] bg-white p-[6px] mb-6 w-full max-w-[800px] overflow-x-auto">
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
            {tab.plus ? tReviews(tab.labelKey) : t(tab.labelKey)}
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
        <button
          type="button"
          onClick={() => setView("external")}
          aria-pressed={view === "external"}
          className={`flex-1 whitespace-nowrap px-3 py-2.5 rounded-[8px] text-[15px] transition-colors ${
            view === "external" ? "bg-accent font-normal text-black" : "font-light text-black"
          }`}
        >
          {tExternal("tab")}
        </button>
      </div>

      {view === "testimonials" ? (
        <TestimonialsPanel />
      ) : view === "external" ? (
        <ExternalRecommendationsPanel />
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
              : statusFilter === "removed"
                ? tReviews("emptyRemoved")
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

              {editing?.id === r.id ? (
                // PRD §8.5 — the comment is editable; the stars are not.
                <div className="mb-3 flex flex-col gap-2">
                  <label htmlFor={`review-comment-${r.id}`} className="text-[14px] text-black">
                    {tReviews("editComment")}
                  </label>
                  <Textarea
                    id={`review-comment-${r.id}`}
                    value={editing.text}
                    onChange={(e) => setEditing({ id: r.id, text: e.target.value })}
                    maxLength={2000}
                    dir="auto"
                    className="min-h-[100px]"
                  />
                  <p className="text-[13px] text-muted-foreground">{tReviews("editCommentHint")}</p>
                  <div className="flex gap-2">
                    <Button
                      onClick={() => saveComment({ id: r.id, text: editing.text })}
                      disabled={isSavingComment}
                      className="bg-accent text-black hover:bg-accent/90"
                    >
                      {tCommon("save")}
                    </Button>
                    <Button variant="outline" onClick={() => setEditing(null)}>
                      {tCommon("cancel")}
                    </Button>
                  </div>
                </div>
              ) : r.comment ? (
                <p dir="auto" className="text-[15px] text-foreground bg-[#f4f7f7] rounded-[8px] p-3 mb-3 whitespace-pre-wrap">
                  {r.comment}
                </p>
              ) : (
                <p className="text-[14px] text-muted-foreground italic mb-3">
                  {t("noWrittenComment")}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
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
                    onClick={() => handleRemove(r.id)}
                    disabled={busyId === r.id}
                    variant="secondary"
                    className="bg-[#ffe0e2] text-destructive hover:bg-[#ffd0d3]"
                  >
                    <X className="size-4 me-1" /> {t("removeFromProfile")}
                  </Button>
                )}
                {(statusFilter === "rejected" || statusFilter === "removed") && (
                  <Button
                    onClick={() => handleApprove(r.id)}
                    disabled={busyId === r.id}
                    className="bg-accent text-black hover:bg-accent/90"
                  >
                    <Check className="size-4 me-1" /> {t("restoreAndApprove")}
                  </Button>
                )}
                {editing?.id !== r.id && (
                  <Button
                    variant="outline"
                    onClick={() => setEditing({ id: r.id, text: r.comment })}
                    disabled={busyId === r.id}
                  >
                    <Pencil className="size-4 me-1" aria-hidden /> {tReviews("editComment")}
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
