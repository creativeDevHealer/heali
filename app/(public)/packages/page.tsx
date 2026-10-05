import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { Suspense } from "react";
import { PackageActions } from "./package-actions";
import { PackagePaymentResult } from "./payment-result";
import { fetchPackageScopeOptions } from "./actions";
import { minSessionsOf } from "./constants";
import {
  TAXONOMY_NAME_COLUMNS,
  localisedNameMap,
  localisedPackage,
} from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { getLocale, getTranslations } from "next-intl/server";
import { CARD_GRID, PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";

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
  searchParams: Promise<{
    tab?: string;
    buy?: string;
    sessions?: string;
    payment?: string;
    value?: string;
  }>;
}) {
  // `buy` — a package card elsewhere (the homepage) links straight into this
  // package's purchase, which opens on arrival. `sessions` carries the count
  // the buyer chose across signing in, so they don't have to choose it again.
  const { tab, buy, sessions: sessionsParam, payment, value } = await searchParams;

  // Client notes 2026-10-04 (part 3) — "my packages" belongs in the wallet, so
  // the tab that listed them here is gone. Old links (and a CardCom return
  // started before the change) land in the wallet with the payment outcome.
  if (tab === "mine") {
    const forward = new URLSearchParams();
    if (payment) forward.set("payment", payment);
    if (value) forward.set("value", value);
    const query = forward.toString();
    redirect(query ? `/wallet?${query}` : "/wallet");
  }

  const t = await getTranslations("packages");
  const tPlus = await getTranslations("packagesPlus");
  const tMore = await getTranslations("walletMore");
  const locale = (await getLocale()) as Locale;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const isLoggedIn = !!user;

  const packages = await fetchPackages();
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

  return (
    <div className="min-h-screen bg-background">
      {/* Back from CardCom with a package or gift purchase (?payment=). */}
      <Suspense fallback={null}>
        <PackagePaymentResult />
      </Suspense>
      <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
        <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">{t("title")}</h1>
        <p className="text-[16px] text-muted-foreground mb-8">
          {t("subtitle")}
        </p>

        {/* Client notes 2026-10-04 (part 3) — the packages they hold are in
            the wallet now; say where, for anyone looking for the old tab. */}
        {isLoggedIn && (
          <Link
            href="/wallet"
            className="mb-8 inline-flex items-center gap-2 text-[15px] font-medium text-primary hover:underline"
          >
            {tMore("myPackagesInWallet")}
            <ArrowLeft className="size-4 ltr:rotate-180" aria-hidden="true" />
          </Link>
        )}

        {packages.length === 0 ? (
          <p className="text-center text-muted-foreground py-20">{t("comingSoon")}</p>
        ) : (
          <div className={CARD_GRID}>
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
        )}
      </div>
    </div>
  );
}
