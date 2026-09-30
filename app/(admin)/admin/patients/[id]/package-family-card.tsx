"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Users } from "lucide-react";
import { fetchPatientPackageFamily } from "./package-family-actions";

/**
 * Family members on this patient's packages (Terms §8.5): whom they authorised,
 * and whose packages they may use. Read-only — the holder manages it from
 * their wallet.
 */
export function PackageFamilyCard({ patientId }: { patientId: string }) {
  const t = useTranslations("packagesPlus");
  const locale = useLocale();
  const { data } = useQuery({
    queryKey: ["admin-patient-package-family", patientId],
    queryFn: () => fetchPatientPackageFamily(patientId),
  });

  if (!data || (data.asHolder.length === 0 && data.asMember.length === 0)) return null;

  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB");

  return (
    <div className="mt-4 rounded-[12px] border border-border bg-white p-6">
      <h2 className="mb-3 flex items-center gap-2 text-[18px] font-semibold text-black">
        <Users className="size-4" />
        {t("adminFamilyTitle")}
      </h2>

      {data.asHolder.map((pkg) => (
        <div key={pkg.packageId} className="mb-3 last:mb-0">
          <p className="mb-1 text-[14px] font-medium text-black">{pkg.packageName}</p>
          <ul className="flex flex-col gap-1">
            {pkg.members.map((m) => (
              <li key={m.id} className="text-[13px]">
                <span className={m.revokedAt ? "text-muted-foreground line-through" : "text-black"}>
                  {m.name}
                </span>{" "}
                <span className="text-muted-foreground" dir="ltr">
                  {m.email}
                </span>
                <span className="block text-[12px] text-muted-foreground">
                  {m.revokedAt
                    ? t("adminFamilyRevokedOn", { date: date(m.revokedAt) })
                    : t("adminFamilyAddedOn", { date: date(m.createdAt) })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {data.asMember.length > 0 && (
        <div className="mt-3 border-t border-border pt-3">
          <p className="mb-1 text-[13px] text-muted-foreground">{t("adminFamilyUsesOf")}</p>
          <ul className="flex flex-col gap-1">
            {data.asMember.map((m) => (
              <li key={`${m.packageId}-${m.holderId}`} className="text-[13px] text-black">
                {m.packageName} ·{" "}
                <Link href={`/admin/patients/${m.holderId}`} className="text-primary hover:underline">
                  {m.holderName || t("familyMemberFallback")}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
