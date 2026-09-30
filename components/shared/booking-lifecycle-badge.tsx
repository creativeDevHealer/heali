"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { LifecycleLabel } from "@/lib/bookings/lifecycle";

// Labels live in `bookingLifecycle.label`, keyed by the label itself; only the
// colour lives here — the same split as StatusBadge.
const STYLE: Record<LifecycleLabel, string> = {
  expired: "bg-muted text-muted-foreground border-border",
  late_canceled: "bg-[#fff4d6] text-[#9a6700] border-[#f2dda0]",
  practitioner_canceled: "bg-destructive/10 text-destructive border-destructive/30",
  no_show: "bg-[#ffe8d6] text-[#9a4a00] border-[#ffd0aa]",
  report_pending: "bg-yellow-100 text-yellow-800 border-yellow-300",
  report_rejected: "bg-destructive/10 text-destructive border-destructive/30",
};

/**
 * The part of a booking's story its status badge can't tell — a request that
 * lapsed, a late cancellation, a no-show, a report waiting on an admin. See
 * `deriveLifecycleLabel`. Renders nothing for a booking with no such state, so
 * it can sit beside every StatusBadge unconditionally.
 */
export function BookingLifecycleBadge({
  label,
  className,
}: {
  label: LifecycleLabel | null | undefined;
  className?: string;
}) {
  const t = useTranslations("bookingLifecycle.label");
  if (!label) return null;
  return (
    <Badge variant="outline" className={cn("text-xs font-medium", STYLE[label], className)}>
      {t(label)}
    </Badge>
  );
}
