import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { Suspense } from "react";
import { PackageActions } from "./package-actions";
import { PackagePaymentResult } from "./payment-result";
import { fetchMyPackages, fetchPackageScopeOptions } from "./actions";
import { minSessionsOf } from "./constants";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedNameMap,
  localisedPackage,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { getLocale, getTranslations } from "next-intl/server";

const GRADIENT_MAP: Record<string, string> = {
  teal: "from-[#21544E] to-[#2d7a6f]",
  green: "from-[#166534] to-[#22c55e]",
  purple: "from-[#581c87] to-[#a855f7]",
  orange: "from-[#9a3412] to-[#f97316]",
};

async function fetchPackages() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("treatment_packages")
    .select("*")
    .order("created_at", { ascending: false });
  return data ?? [];
}

export default async function PackagesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; buy?: string; sessions?: string }>;
}) {
  const t = await getTranslations("packages");
  const tPlus = await getTranslations("packagesPlus");
  const locale = (await getLocale()) as Locale;
  // `buy` — a package card elsewhere (the homepage) links straight into this
  // package's purchase, which opens on arrival. `sessions` carries the count
  // the buyer chose across signing in, so they don't have to choose it again.
  const { tab, buy, sessions: sessionsParam } = await searchParams;
  const activeTab: "all" | "mine" = tab === "mine" ? "mine" : "all";

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const isLoggedIn = !!user;

  const packages = activeTab === "all" ? await fetchPackages() : [];
  // Only a "customer chooses" package (the Starter package) needs the list of
  // fields to pick from.
  const scopeOptions = packages.some((p) => p.buyer_chooses_scope)
    ? await fetchPackageScopeOptions()
    : [];

  // P64 — what a package unlocks, resolved to names for display.
  const admin = createAdminClient();
  const [{ data: domains }, { data: specialties }] = await Promise.all([
    admin.from("treatment_domains").select(TAXONOMY_NAME_COLUMNS),
    admin.from("specialties").select("id, name, name_en"),
  ]);
  const domainNames = localisedNameMap(domains, locale);
  const specialtyNames = localisedNameMap(specialties, locale);

  const redeemableText = (pkg: Record<string, unknown>) => {
    if (pkg.buyer_chooses_scope) return t("redeemableChoice");
    const domainIds = (pkg.domain_ids as string[]) ?? [];
    const specialtyIds = (pkg.specialty_ids as string[] | undefined) ?? [];
    if (domainIds.length === 0 && specialtyIds.length === 0) return t("redeemableAll");
    // Specialties are the narrower limit, so they name the package when set.
    const names =
      specialtyIds.length > 0
        ? specialtyIds.map((id) => specialtyNames.get(id))
        : domainIds.map((id) => domainNames.get(id));
    return `${t("redeemableIn")}: ${names.filter(Boolean).join(", ")}`;
  };

  // P60 — "my packages" is now backed by real purchases.
  const myPackages = activeTab === "mine" && isLoggedIn ? await fetchMyPackages() : [];

  return (
    <div className="min-h-screen bg-background">
      {/* Back from CardCom with a package or gift purchase (?payment=). */}
      <Suspense fallback={null}>
        <PackagePaymentResult />
      </Suspense>
      <div className="mx-auto max-w-[1440px] px-4 md:px-[50px] py-6 md:py-10">
        <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">{t("title")}</h1>
        <p className="text-[16px] text-muted-foreground mb-8">
          {t("subtitle")}
        </p>

        {/* Tab switcher — matches practitioner profile page pattern */}
        <div className="flex rounded-[10px] bg-white p-[6px] mb-8 w-full max-w-[420px]">
          <Link
            href="/packages"
            className={`flex-1 py-2.5 rounded-[8px] text-[16px] text-center transition-colors ${
              activeTab === "all" ? "bg-accent font-normal text-black" : "font-light text-black"
            }`}
          >
            {t("allPackages")}
          </Link>
          <Link
            href="/packages?tab=mine"
            className={`flex-1 py-2.5 rounded-[8px] text-[16px] text-center transition-colors ${
              activeTab === "mine" ? "bg-accent font-normal text-black" : "font-light text-black"
            }`}
          >
            {t("myPackages")}
          </Link>
        </div>

        {activeTab === "all" ? (
          packages.length === 0 ? (
            <p className="text-center text-muted-foreground py-20">{t("comingSoon")}</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
              {packages.map((pkg) => {
                const gradient = GRADIENT_MAP[pkg.gradient_theme] ?? GRADIENT_MAP.teal;
                // Client notes 2026-09-28 §2 — the buyer chooses how many
                // sessions from the admin's minimum, so the card quotes "from".
                const minSessions = minSessionsOf(pkg);
                const fromPrice = Number((minSessions * Number(pkg.price_per_treatment)).toFixed(2));
                const display = localisedPackage(pkg, locale);

                return (
                  <PackageActions
                    key={pkg.id}
                    pkg={{
                      id: pkg.id,
                      name: display.name,
                      pricePerTreatment: Number(pkg.price_per_treatment),
                      numTreatments: pkg.num_treatments,
                      minSessions,
                      buyerChoosesScope: Boolean(pkg.buyer_chooses_scope),
                    }}
                    initialSessions={buy === pkg.id && sessionsParam ? Number(sessionsParam) : undefined}
                    scopeOptions={pkg.buyer_chooses_scope ? scopeOptions : undefined}
                    isLoggedIn={isLoggedIn}
                    autoOpen={buy === pkg.id}
                    className={`rounded-[20px] bg-gradient-to-br ${gradient} p-6 text-white shadow-lg hover:scale-[1.02] transition-transform`}
                  >
                    <div className="size-[48px] rounded-[12px] bg-white/20 backdrop-blur flex items-center justify-center mb-4">
                      <span className="text-[20px]">✦</span>
                    </div>
                    <h3 className="text-[20px] font-bold mb-2">{display.name}</h3>
                    {display.description && (
                      <p className="text-[14px] text-white/80 mb-4 line-clamp-3">{display.description}</p>
                    )}
                    <div className="flex items-baseline gap-1 mb-1">
                      <span className="text-[28px] font-bold">₪{Number(pkg.price_per_treatment)}</span>
                      <span className="text-[14px] text-white/70">{t("perTreatment")}</span>
                    </div>
                    <p className="text-[14px] text-white/70">
                      {tPlus("fromSessions", { count: minSessions })} ·{" "}
                      {tPlus("fromTotal", { amount: fromPrice })}
                    </p>
                    {/* P64 — say what the package unlocks, since it decides what
                        the holder can book */}
                    <p className="mt-2 text-[13px] text-white/70">{redeemableText(pkg)}</p>
                  </PackageActions>
                );
              })}
            </div>
          )
        ) : !isLoggedIn ? (
          <div className="rounded-[20px] border border-border bg-white py-16 px-6 text-center">
            <h2 className="text-[22px] md:text-[24px] font-semibold text-black mb-2">
              {t("loginTitle")}
            </h2>
            <p className="text-[15px] font-light text-muted-foreground mb-6 max-w-[420px] mx-auto">
              {t("loginBody")}
            </p>
            <Link
              href="/login"
              className="inline-flex h-[44px] items-center justify-center rounded-[10px] bg-primary px-8 text-[16px] font-medium text-white hover:bg-primary/90 transition-colors"
            >
              {t("login")}
            </Link>
          </div>
        ) : myPackages.length === 0 ? (
          <div className="rounded-[20px] border border-border bg-white py-16 px-6 text-center">
            <h2 className="text-[22px] md:text-[24px] font-semibold text-black mb-2">
              {t("emptyTitle")}
            </h2>
            <p className="text-[15px] font-light text-muted-foreground mb-6 max-w-[420px] mx-auto">
              {t("emptyBody")}
            </p>
            <Link
              href="/packages"
              className="inline-flex h-[44px] items-center justify-center rounded-[10px] bg-accent px-8 text-[16px] font-medium text-black hover:bg-accent/90 transition-colors"
            >
              {t("browse")}
            </Link>
          </div>
        ) : (
          /* P60 — owned packages, with what's left in each */
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {myPackages.map((owned) => (
              <div
                key={owned.id}
                className="rounded-[20px] border border-border bg-white p-6"
              >
                <h3 className="mb-1 text-[20px] font-bold text-black">{owned.packageName}</h3>
                <p className="mb-4 text-[14px] text-muted-foreground">
                  {owned.isOpen
                    ? t("allTreatments")
                    : (owned.specialtyNames.length > 0 ? owned.specialtyNames : owned.domainNames).join(", ") || "—"}
                </p>
                <p className="text-[28px] font-bold tabular-nums text-black">
                  {owned.remainingSessions}
                  <span className="text-[15px] font-normal text-muted-foreground">
                    {" "}
                    {t("outOf")} {owned.totalSessions} {t("treatments")}
                  </span>
                </p>
                <div className="mt-3 h-2 w-full rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{
                      width: `${
                        owned.totalSessions === 0
                          ? 0
                          : Math.round((owned.remainingSessions / owned.totalSessions) * 100)
                      }%`,
                    }}
                  />
                </div>
                <p className="mt-4 text-[13px] text-muted-foreground">
                  {owned.source === "gift"
                    ? t("receivedAsGift")
                    : owned.source === "conversion"
                      ? tPlus("convertedPackage")
                      : t("purchasedByYou")}{" "}
                  ·{" "}
                  {new Date(owned.createdAt).toLocaleDateString(locale === "he" ? "he-IL" : "en-GB")}
                </p>
                {/* Terms §9 — a cancelled package stays in the list for the
                    record, but there is nothing left to book with. */}
                {owned.canceled ? (
                  <p className="mt-4 inline-flex rounded-full bg-[#f4f7f7] px-3 py-1 text-[13px] text-muted-foreground">
                    {tPlus("packageCanceled")}
                  </p>
                ) : (
                  <Link
                    href="/discovery"
                    className="mt-4 inline-flex h-[42px] items-center justify-center rounded-[10px] bg-primary px-6 text-[15px] font-medium text-white transition-colors hover:bg-primary/90"
                  >
                    {t("bookTreatment")}
                  </Link>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
