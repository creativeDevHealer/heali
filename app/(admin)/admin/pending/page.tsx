"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shared/empty-state";
import { fetchPendingQueue, type PendingCategory } from "./actions";
import { OutcomeReportsSection } from "./outcome-reports-section";

// Category labels live in `admin.pending`, keyed here so the queue reads in the
// viewer's language rather than the server action's hardcoded Hebrew. The
// outcome-report category's label is in `bookingLifecycle.pending` instead.
const CATEGORY_KEYS: Record<Exclude<PendingCategory, "outcome_report">, string> = {
  new_therapist: "categoryNewTherapist",
  certification: "categoryCertification",
  client_invoice: "categoryClientInvoice",
  profile_change: "categoryProfileChange",
  article: "categoryArticle",
  monthly_receipt: "categoryMonthlyReceipt",
  review: "categoryReview",
};

const CATEGORY_ORDER: PendingCategory[] = [
  "new_therapist",
  "certification",
  "client_invoice",
  "profile_change",
  "article",
  "monthly_receipt",
  "review",
  "outcome_report",
];

// Each type gets its own badge colour so the table is scannable by category
// without reading the label (#75).
const CATEGORY_STYLE: Record<PendingCategory, string> = {
  new_therapist: "bg-[#e0ecff] text-[#1e40af] border-[#bfd6ff]",
  certification: "bg-[#e9deff] text-[#5b21b6] border-[#d3bfff]",
  client_invoice: "bg-[#fff4d6] text-[#9a6700] border-[#f2dda0]",
  profile_change: "bg-[#dff5ef] text-[#0f5f4d] border-[#b9e6da]",
  article: "bg-[#ffe8d6] text-[#9a4a00] border-[#ffd0aa]",
  monthly_receipt: "bg-[#f1f5f4] text-[#4a6260] border-[#cddbdb]",
  review: "bg-[#e0ffed] text-[#0d8a27] border-[#b6f0c9]",
  outcome_report: "bg-[#ffe0e2] text-[#b0141c] border-[#ffc2c6]",
};

/** BCP-47 tag for the active UI language, so dates follow the chosen locale. */
function formatDate(iso: string, locale: string) {
  return new Date(iso).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export default function AdminPendingPage() {
  const t = useTranslations("admin.pending");
  const tLife = useTranslations("bookingLifecycle.pending");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const [filter, setFilter] = useState<PendingCategory | "all">("all");
  const [search, setSearch] = useState("");
  const categoryLabel = (key: PendingCategory) =>
    key === "outcome_report" ? tLife("categoryOutcomeReport") : t(CATEGORY_KEYS[key]);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-pending"],
    queryFn: fetchPendingQueue,
    // #74 — the badge and counts are meant to be live.
    refetchInterval: 30_000,
  });

  const visible = useMemo(() => {
    const items = data?.items ?? [];
    const q = search.trim();
    return items.filter((item) => {
      if (filter !== "all" && item.category !== filter) return false;
      if (q && !item.therapistName.includes(q)) return false;
      return true;
    });
  }, [data, filter, search]);

  if (isLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">
          {t("retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1200px] px-4 md:px-[30px] py-6 md:py-10">
      <div className="mb-6">
        <h1 className="text-[28px] md:text-[34px] font-bold text-black">{t("title")}</h1>
        <p className="mt-1 text-[15px] text-muted-foreground">{t("subtitle")}</p>
      </div>

      {/* #75 — one card per type. A count of 0 still shows, so the admin
          always sees the full set of categories. */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        {CATEGORY_ORDER.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(filter === key ? "all" : key)}
            className={`rounded-[12px] border p-3 text-right transition-colors ${
              filter === key
                ? "border-primary bg-primary/5"
                : "border-border bg-white hover:border-primary/40"
            }`}
          >
            <span className="block text-[24px] font-semibold tabular-nums text-black">
              {data.counts[key]}
            </span>
            <span className="block text-[12px] leading-tight text-muted-foreground">
              {categoryLabel(key)}
            </span>
          </button>
        ))}
      </div>

      {/* Terms §6.2 / Agreement §7.2, §8.2 — reviewed right here rather than
          on another screen. */}
      {(filter === "all" || filter === "outcome_report") && <OutcomeReportsSection />}

      {/* Filter pills + name search */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFilter("all")}
          className={`rounded-full px-4 py-2 text-[14px] transition-colors ${
            filter === "all"
              ? "bg-primary text-white"
              : "border border-border bg-white text-black hover:bg-muted/5"
          }`}
        >
          {tCommon("all")}
        </button>
        {CATEGORY_ORDER.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-full px-4 py-2 text-[14px] transition-colors ${
              filter === key
                ? "bg-primary text-white"
                : "border border-border bg-white text-black hover:bg-muted/5"
            }`}
          >
            {categoryLabel(key)}
          </button>
        ))}

        <div className="relative ms-auto w-full max-w-[260px]">
          <Search className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("searchPlaceholder")}
            className="ps-10 h-[44px]"
          />
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title={data.total === 0 ? t("emptyTitle") : t("emptyFilteredTitle")}
          description={
            data.total === 0 ? t("emptyDescription") : t("emptyFilteredDescription")
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-[12px] border border-border bg-white">
          <table className="w-full min-w-[720px] text-[14px]">
            <thead>
              <tr className="border-b border-border text-[12px] uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3 text-right font-semibold">{t("colType")}</th>
                <th className="px-4 py-3 text-right font-semibold">{t("colItem")}</th>
                <th className="px-4 py-3 text-right font-semibold">{t("colTherapist")}</th>
                <th className="px-4 py-3 text-right font-semibold">{t("colDate")}</th>
                <th className="px-4 py-3 text-right font-semibold">{t("colActions")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((item) => (
                <tr key={item.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full border px-2.5 py-1 text-[12px] font-medium ${CATEGORY_STYLE[item.category]}`}
                    >
                      {categoryLabel(item.category)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-black">{item.label}</td>
                  <td className="px-4 py-3 text-black">{item.therapistName || "—"}</td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">
                    {formatDate(item.createdAt, locale)}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={item.href}
                      className="text-[14px] text-primary underline-offset-4 hover:underline"
                    >
                      {t("openForReview")}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
