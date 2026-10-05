import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { CalendarPlus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { heldPackages, packageLabels } from "@/lib/packages/redeem";
import { redeemHref } from "@/lib/packages/redeem-link";
import type { Locale } from "@/i18n/request";

/**
 * The packages a signed-in patient can book with right now, each with what it
 * covers, the sessions left and "מימוש טיפול" — client notes 2026-10-04: the
 * patient should see clearly which package they hold, and redeeming one should
 * lead to the therapists it can be used with. The home sidebar used to show
 * only a combined session count.
 *
 * Renders nothing for someone without an active package.
 */
export async function HeldPackages() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const packages = await heldPackages(user);
  if (packages.length === 0) return null;

  const locale = (await getLocale()) as Locale;
  const [labels, t, tPlus] = await Promise.all([
    packageLabels(locale),
    getTranslations("accountFix"),
    getTranslations("packagesPlus"),
  ]);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[16px] font-medium text-black">{t("heldPackagesTitle")}</h2>
        <Link href="/wallet" className="text-[14px] font-medium text-primary hover:underline">
          {t("heldPackagesToWallet")}
        </Link>
      </div>
      <ul className="flex flex-col gap-3">
        {packages.map((pkg) => (
          <li
            key={pkg.id}
            className="flex flex-col gap-2 rounded-[10px] bg-white px-[13px] py-4 shadow-[0px_2px_8px_rgba(0,0,0,0.12)]"
          >
            <div className="min-w-0">
              <p className="truncate text-[16px] font-semibold text-black">{labels.name(pkg)}</p>
              <p className="text-[13px] text-muted-foreground">
                {pkg.sharedBy !== null
                  ? `${tPlus("sharedBy", { name: pkg.sharedBy || tPlus("familyMemberFallback") })} · `
                  : ""}
                {labels.coverage(pkg)}
              </p>
            </div>
            <p className="text-[14px] text-foreground">
              {t("sessionsLeft", { count: pkg.remainingSessions, total: pkg.totalSessions })}
            </p>
            <Link
              href={redeemHref(pkg.id)}
              className="inline-flex w-fit items-center gap-1.5 rounded-[10px] bg-primary px-3 py-2 text-[13px] font-medium text-white transition-colors hover:bg-primary/90"
            >
              <CalendarPlus className="size-4" />
              {t("redeemTreatment")}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
