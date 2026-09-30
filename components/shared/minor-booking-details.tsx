"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { mustArriveAccompanied, type BookingMinor } from "@/lib/bookings/minor";

/**
 * Who a minor's booking is for — Terms of Use §4. Shown to the therapist next
 * to the booking and to the parent on the confirmation screen, including
 * whether the child has to come with an adult (under 16) or may come alone.
 */
export function MinorBookingDetails({
  minor,
  className,
}: {
  minor: BookingMinor;
  className?: string;
}) {
  const t = useTranslations("bookingOptions");
  return (
    <div className={cn("flex flex-col gap-0.5 text-[12px]", className)}>
      <span className="font-medium text-[#9A6700]">
        {t("forMinorNamed", { name: minor.name, age: minor.age })}
      </span>
      <span className="text-muted-foreground">
        {t("guardianNamed", { name: minor.guardianName })}
      </span>
      <span className="text-muted-foreground">
        {mustArriveAccompanied(minor.age) ? t("arrivesWithAdult") : t("mayArriveAlone")}
      </span>
    </div>
  );
}
