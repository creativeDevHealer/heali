"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, CalendarPlus, Gift, Repeat, Users } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import type { CancellationTarget } from "@/lib/packages/cancellation";
import { redeemHref } from "@/lib/packages/redeem-link";
import { fetchWalletPackages, type WalletOwnedPackage } from "./package-actions";
import {
  CancelPackageDialog,
  ConvertPackageDialog,
  FamilyMembersDialog,
  formatWalletDate,
  walletPackagesKey,
} from "./package-dialogs";

/**
 * The wallet's packages, one card each — 2026-10.
 *
 * Each package the patient holds can be shared with family members (Terms
 * §8.5), converted into another package (client notes 2026-09-28 §3), or
 * cancelled and refunded within 14 days (Terms §8.6, §9). Packages family
 * members shared with this patient are listed below their own, and gifts they
 * bought — which they may cancel too — below that.
 */
export function WalletPackages() {
  const t = useTranslations("packagesPlus");
  const tPackages = useTranslations("packages");
  const tAccount = useTranslations("accountFix");
  const locale = useLocale();

  // The convert dialog keeps the package as it was when opened: the optimistic
  // update empties it while the conversion runs, and the preview must not
  // change under the patient's confirm.
  const [converting, setConverting] = useState<WalletOwnedPackage | null>(null);
  // The family dialog reads the live row, so adds and removals show at once.
  const [familyId, setFamilyId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<CancellationTarget | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: walletPackagesKey(locale),
    queryFn: () => fetchWalletPackages(),
  });

  if (isLoading) {
    return (
      <div className="mb-8 flex justify-center py-6">
        <Spinner />
      </div>
    );
  }
  if (!data || (data.owned.length === 0 && data.shared.length === 0 && data.sentGifts.length === 0)) {
    return null;
  }

  const familyPackage = familyId ? data.owned.find((p) => p.id === familyId) ?? null : null;

  const sourceLabel = (pkg: WalletOwnedPackage): string | null => {
    if (pkg.source === "gift") {
      const badgeShown = !pkg.canceled && !pkg.pendingCancellation;
      return badgeShown ? null : tPackages("receivedAsGift");
    }
    if (pkg.source === "conversion") {
      return pkg.convertedFromName !== null ? null : t("convertedPackage");
    }
    return tPackages("purchasedByYou");
  };

  return (
    <div className="mb-8 flex flex-col gap-8">
      {data.owned.length > 0 && (
        <section>
          <h2 className="mb-4 text-[18px] font-semibold text-black">{t("myPackagesTitle")}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {data.owned.map((pkg) => {
              const optimistic = pkg.id.startsWith("converting-");
              const live = !pkg.canceled && !optimistic;
              const source = sourceLabel(pkg);
              return (
                <div
                  key={pkg.id}
                  className="flex flex-col gap-3 rounded-[16px] border border-border bg-white p-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-[17px] font-semibold text-black">{pkg.packageName}</h3>
                      <p className="text-[13px] text-muted-foreground">{pkg.scopeLabel}</p>
                    </div>
                    {pkg.canceled ? (
                      <span className="shrink-0 rounded-full bg-[#f4f7f7] px-3 py-1 text-[12px] text-muted-foreground">
                        {t("packageCanceled")}
                      </span>
                    ) : pkg.pendingCancellation ? (
                      <span className="shrink-0 rounded-full bg-[#FFF4D6] px-3 py-1 text-[12px] font-medium text-[#9A6700]">
                        {t("cancelPendingBadge")}
                      </span>
                    ) : pkg.source === "gift" ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent/20 px-3 py-1 text-[12px] text-primary">
                        <Gift className="size-3" />
                        {tPackages("receivedAsGift")}
                      </span>
                    ) : null}
                  </div>

                  <p className="text-[26px] font-bold tabular-nums text-black">
                    {pkg.remainingSessions}
                    <span className="text-[14px] font-normal text-muted-foreground">
                      {" "}
                      {t("ofSessions", { total: pkg.totalSessions })}
                    </span>
                  </p>
                  <div className="h-2 w-full rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{
                        width: `${
                          pkg.totalSessions === 0
                            ? 0
                            : Math.round((pkg.remainingSessions / pkg.totalSessions) * 100)
                        }%`,
                      }}
                    />
                  </div>

                  {pkg.convertedFromName !== null && (
                    <p className="text-[13px] text-muted-foreground">
                      {t("convertedFromNote", { name: pkg.convertedFromName || "—" })}
                    </p>
                  )}
                  {pkg.convertedToName !== null && (
                    <p className="text-[13px] text-muted-foreground">
                      {t("convertedToNote", { name: pkg.convertedToName || "—" })}
                    </p>
                  )}
                  <p className="text-[12px] text-muted-foreground">
                    {/* Where it came from, as the old "my packages" tab on
                        /packages said it (client notes 2026-10-04, part 3) —
                        unless the badge or the conversion note says so already. */}
                    {source && <>{source} · </>}
                    {formatWalletDate(pkg.createdAt, locale)}
                    {/* Client notes 2026-10-04 — the number on the confirmation email. */}
                    {pkg.orderNumber && (
                      <>
                        {" · "}
                        {tAccount("orderNumberLabel")} <bdi dir="ltr">{pkg.orderNumber}</bdi>
                      </>
                    )}
                  </p>

                  {live && (
                    <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-3">
                      {/* Client notes 2026-10-04 — "מימוש טיפול": the therapists
                          this package can be booked with, not the whole list.
                          First in the DOM, so it leads on the visual right. */}
                      {pkg.remainingSessions > 0 && !pkg.pendingCancellation && (
                        <Link
                          href={redeemHref(pkg.id)}
                          className="inline-flex items-center gap-1.5 rounded-[10px] bg-primary px-3 py-2 text-[13px] font-medium text-white transition-colors hover:bg-primary/90"
                        >
                          <CalendarPlus className="size-4" />
                          {tAccount("redeemTreatment")}
                        </Link>
                      )}
                      <button
                        type="button"
                        onClick={() => setFamilyId(pkg.id)}
                        className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#f4f7f7] px-3 py-2 text-[13px] font-medium text-foreground transition-colors hover:bg-[#e9efef]"
                      >
                        <Users className="size-4" />
                        {pkg.members.length > 0
                          ? t("familyActionCount", { count: pkg.members.length })
                          : t("familyAction")}
                      </button>
                      {pkg.remainingSessions > 0 && !pkg.pendingCancellation && (
                        <button
                          type="button"
                          onClick={() => setConverting(pkg)}
                          className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#f4f7f7] px-3 py-2 text-[13px] font-medium text-foreground transition-colors hover:bg-[#e9efef]"
                        >
                          <Repeat className="size-4" />
                          {t("convertAction")}
                        </button>
                      )}
                      {!pkg.pendingCancellation && (
                        <button
                          type="button"
                          onClick={() => setCancelTarget({ patientPackageId: pkg.id })}
                          className="ms-auto text-[13px] text-muted-foreground underline hover:text-destructive"
                        >
                          {t("cancelAction")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Terms §8.5 — packages family members shared with this patient. */}
      {data.shared.length > 0 && (
        <section>
          <h2 className="mb-1 text-[18px] font-semibold text-black">{t("sharedTitle")}</h2>
          <p className="mb-4 text-[14px] text-muted-foreground">{t("sharedSubtitle")}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            {data.shared.map((pkg) => (
              <div key={pkg.id} className="flex flex-col gap-2 rounded-[16px] border border-border bg-white p-5">
                <h3 className="truncate text-[17px] font-semibold text-black">{pkg.packageName}</h3>
                <p className="text-[13px] text-muted-foreground">
                  {t("sharedBy", { name: pkg.holderName || t("familyMemberFallback") })} · {pkg.scopeLabel}
                </p>
                <p className="text-[22px] font-bold tabular-nums text-black">
                  {pkg.remainingSessions}
                  <span className="text-[14px] font-normal text-muted-foreground">
                    {" "}
                    {t("ofSessions", { total: pkg.totalSessions })}
                  </span>
                </p>
                {pkg.remainingSessions > 0 && (
                  <Link
                    href={redeemHref(pkg.id)}
                    className="mt-1 inline-flex w-fit items-center gap-2 rounded-[10px] bg-primary px-4 py-2 text-[14px] font-medium text-white transition-colors hover:bg-primary/90"
                  >
                    {tAccount("redeemTreatment")}
                    <ArrowLeft className="size-4 ltr:rotate-180" />
                  </Link>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Terms §8.6 — the buyer of a gift may ask to cancel it too. */}
      {data.sentGifts.length > 0 && (
        <section>
          <h2 className="mb-4 text-[18px] font-semibold text-black">{t("sentGiftsTitle")}</h2>
          <ul className="flex flex-col gap-3">
            {data.sentGifts.map((gift) => (
              <li
                key={gift.id}
                className="flex flex-col justify-between gap-2 rounded-[12px] border border-border bg-white p-4 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-medium text-black">
                    {t("sentGiftLine", { name: gift.packageName, recipient: gift.recipientName })}
                  </p>
                  <p className="text-[13px] text-muted-foreground">
                    {t("sessionsCount", { count: gift.sessions })} ·{" "}
                    {formatWalletDate(gift.createdAt, locale)} ·{" "}
                    {gift.claimed ? t("giftClaimed") : t("giftNotClaimed")}
                  </p>
                </div>
                {gift.canceled ? (
                  <span className="shrink-0 rounded-full bg-[#f4f7f7] px-3 py-1 text-[12px] text-muted-foreground">
                    {t("packageCanceled")}
                  </span>
                ) : gift.pendingCancellation ? (
                  <span className="shrink-0 rounded-full bg-[#FFF4D6] px-3 py-1 text-[12px] font-medium text-[#9A6700]">
                    {t("cancelPendingBadge")}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCancelTarget({ giftId: gift.id })}
                    className="shrink-0 text-[13px] text-muted-foreground underline hover:text-destructive"
                  >
                    {t("cancelAction")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {converting && <ConvertPackageDialog pkg={converting} onClose={() => setConverting(null)} />}
      {familyPackage && <FamilyMembersDialog pkg={familyPackage} onClose={() => setFamilyId(null)} />}
      {cancelTarget && <CancelPackageDialog target={cancelTarget} onClose={() => setCancelTarget(null)} />}
    </div>
  );
}
