import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ChevronLeft } from "lucide-react";
import { PractitionerCard, type PractitionerCardData } from "@/components/shared/practitioner-card";
import { CARD_GRID_WITH_SIDEBAR } from "@/components/shared/page-container";
import { searchPractitioners } from "@/app/(public)/discovery/actions";
import { createClient } from "@/lib/supabase/server";
import { heldPackages, packageLabels, type RedeemablePackage } from "@/lib/packages/redeem";
import { redeemHref } from "@/lib/packages/redeem-link";
import { cardFromListItem } from "@/lib/search/card-data";
import type { Locale } from "@/i18n/request";

/**
 * "Therapists you can book with your package" on the signed-in home — client
 * notes 2026-10-04 (part 3). One row per package the patient can book with
 * right now (their own or one shared with them), listing therapists that
 * package covers, with the way to the full list (the same filtered discovery
 * page "מימוש טיפול" opens).
 *
 * The list is searchPractitioners with the package as its filter, so the row,
 * the discovery list and the booking flow agree on who qualifies.
 */

/** A home page is not the wallet: two packages at most, a row of cards each. */
const MAX_SECTIONS = 2;
const CARDS_PER_SECTION = 3;

export interface PackageSection {
  packageId: string;
  name: string;
  coverage: string;
  remainingSessions: number;
  practitioners: PractitionerCardData[];
}

/**
 * Two packages that cover the same thing (a second purchase of the same
 * package) would list the same therapists twice; the first — the most recent
 * of the patient's own — stands for both.
 */
function onePerCoverage(packages: RedeemablePackage[]): RedeemablePackage[] {
  const seen = new Set<string>();
  return packages.filter((pkg) => {
    const key = `${[...pkg.domainIds].sort().join(",")}|${[...pkg.specialtyIds].sort().join(",")}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The rows to show — empty for a guest, a patient without a package, or a package nobody takes yet. */
export async function fetchPackageSections(): Promise<PackageSection[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const packages = onePerCoverage(await heldPackages(user)).slice(0, MAX_SECTIONS);
  if (packages.length === 0) return [];

  const [labels, results] = await Promise.all([
    packageLabels((await getLocale()) as Locale),
    Promise.all(
      packages.map((pkg) =>
        searchPractitioners({ walletPackageId: pkg.id, limit: CARDS_PER_SECTION, sortBy: "rating" })
      )
    ),
  ]);

  return packages.flatMap((pkg, i) =>
    results[i].practitioners.length === 0
      ? []
      : [
          {
            packageId: pkg.id,
            name: labels.name(pkg),
            coverage: labels.coverage(pkg),
            remainingSessions: pkg.remainingSessions,
            practitioners: results[i].practitioners.map((p) => cardFromListItem(p)),
          },
        ]
  );
}

export async function PackagePractitioners({ sections }: { sections: PackageSection[] }) {
  if (sections.length === 0) return null;
  const [t, tAccount] = await Promise.all([
    getTranslations("discoveryMore"),
    getTranslations("accountFix"),
  ]);

  return (
    <>
      {sections.map((section) => (
        <section key={section.packageId} aria-labelledby={`package-row-${section.packageId}`}>
          {/* Heading first in the DOM (the visual right in RTL), "see all" at the end. */}
          <div className="mb-5 flex items-end justify-between gap-3">
            <div className="min-w-0">
              <h2
                id={`package-row-${section.packageId}`}
                className="text-[20px] font-medium text-black md:text-[22px]"
              >
                {t("packageSectionTitle", { name: section.name })}
              </h2>
              <p className="mt-1 text-[14px] text-muted-foreground">
                {tAccount("redeemBannerDetails", {
                  coverage: section.coverage,
                  count: section.remainingSessions,
                })}
              </p>
            </div>
            <Link
              href={redeemHref(section.packageId)}
              className="inline-flex shrink-0 items-center gap-1 text-[14px] font-medium text-primary hover:underline"
            >
              {t("packageSectionSeeAll")}
              <ChevronLeft className="size-4 ltr:rotate-180" aria-hidden />
            </Link>
          </div>
          <div className={CARD_GRID_WITH_SIDEBAR}>
            {section.practitioners.map((p) => (
              // Booking from here pays with this package when it covers the
              // therapist's treatment (part 3 — redeem → booking).
              <PractitionerCard
                key={`${section.packageId}-${p.id}`}
                practitioner={p}
                redeemPackageId={section.packageId}
              />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
