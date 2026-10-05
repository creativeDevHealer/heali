import Link from "next/link";
import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { Package, ChevronLeft } from "lucide-react";
import { Hero } from "@/app/(public)/_sections/hero";
import { DomainsCarousel } from "@/app/(public)/_sections/domains-carousel";
import { PractitionerCard, type PractitionerCardData } from "@/components/shared/practitioner-card";
import { searchPractitioners } from "@/app/(public)/discovery/actions";
import { fetchMyMatches } from "@/app/(public)/questionnaire/match-actions";
import { RecommendedSection } from "./recommended-section";
import { fetchWalletData } from "@/app/(patient)/wallet/actions";
import { fetchConversations, type ConversationListItem } from "@/lib/messaging/actions";
import { fetchSiteCopy } from "@/lib/settings/site-copy";
import type { Locale } from "@/i18n/request";
import { CARD_GRID_WITH_SIDEBAR, PAGE_CONTAINER } from "@/components/shared/page-container";
import { HeldPackages } from "@/components/patient/held-packages";
import { cardFromListItem } from "@/lib/search/card-data";
import { PackagePractitioners, fetchPackageSections } from "./package-practitioners";

/** BCP-47 tag for the active UI language, used for every date and number here. */
function intlLocale(locale: string) {
  return locale === "he" ? "he-IL" : "en-GB";
}

/**
 * The wallet at a glance — the treatments balance, plus a green credit box
 * only when there is credit (client request, 2026-09: the balance, not a
 * text breakdown).
 */
async function WalletCard({
  treatmentsBalance,
  creditBalance,
}: {
  treatmentsBalance: number;
  creditBalance: number;
}) {
  const t = await getTranslations("patient.home");
  // The card heading is the same label as the page it links to.
  const tWallet = await getTranslations("patient.wallet");
  const locale = await getLocale();

  return (
    <Link
      href="/wallet"
      className="flex flex-col items-end gap-3 rounded-[10px] bg-white px-[13px] py-[18px] shadow-[0px_2px_8px_rgba(0,0,0,0.12)]"
    >
      <p className="text-[18px] font-medium text-black">{tWallet("title")}</p>
      <div className="flex items-center gap-[6px]">
        <span className="text-[16px] text-black">
          {t("treatmentsAvailable", { count: treatmentsBalance })}
        </span>
        <Package className="size-[20px] text-primary" />
      </div>
      {creditBalance > 0 && (
        <span className="rounded-[8px] bg-[#e0ffed] px-3 py-1.5 text-[14px] font-medium text-[#0d8a27]">
          {t("creditAvailable", { amount: creditBalance.toLocaleString(intlLocale(locale)) })}
        </span>
      )}
    </Link>
  );
}

function fmtTime(iso: string | null, locale: string): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(intlLocale(locale), {
    day: "numeric",
    month: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function RecentMessages({ conversations }: { conversations: ConversationListItem[] }) {
  const t = await getTranslations("patient.home");
  const locale = await getLocale();

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[16px] font-medium text-black">{t("recentMessages")}</p>
      {conversations.length === 0 ? (
        <p className="rounded-[10px] border border-border-input bg-white px-[10px] py-4 text-right text-[14px] font-light text-muted-foreground">
          {t("noMessages")}
        </p>
      ) : (
        conversations.slice(0, 4).map((m) => (
          <div
            key={m.id}
            className="flex items-center gap-[10px] rounded-[10px] border border-border-input bg-white px-[10px] py-3"
          >
            {/* Text (right) */}
            <div className="flex flex-1 flex-col items-end gap-[7px] min-w-0">
              <p className="w-full text-right text-[16px] font-medium text-black truncate">{m.otherUserName}</p>
              {m.lastMessageAt && (
                <span className="rounded-[8px] bg-gradient-to-b from-[#ebecec] to-white px-3 py-1 text-[12px] font-light text-black">
                  {fmtTime(m.lastMessageAt, locale)}
                </span>
              )}
              <p className="w-full text-right text-[14px] font-light leading-[18px] text-muted-foreground line-clamp-2">
                {m.lastMessage || "—"}
              </p>
            </div>
            {/* Avatar (left) */}
            <div className="relative size-[72px] shrink-0 overflow-hidden rounded-full bg-gradient-to-b from-[#ebecec] to-white">
              <Image
                src={m.otherUserAvatarUrl || "/images/practitioners/practitioner-1.jpg"}
                alt={m.otherUserName}
                fill
                className="object-cover"
              />
            </div>
          </div>
        ))
      )}
      <Link
        href="/patient-messages"
        className="flex items-center justify-center gap-1 pt-1 text-[14px] font-medium text-primary"
      >
        {t("viewAllMessages")}
        <ChevronLeft className="size-4" />
      </Link>
    </div>
  );
}


export default async function PatientHomePage() {
  const t = await getTranslations("patient.home");
  // Real data — top-rated approved practitioners, the patient's saved
  // assistant matches, their wallet, and their recent conversations. Empty
  // states render when there's nothing yet.
  const [{ practitioners }, matches, wallet, conversations, copy, packageSections] = await Promise.all([
    searchPractitioners({ limit: 9, sortBy: "rating" }),
    fetchMyMatches(),
    fetchWalletData(),
    fetchConversations(),
    fetchSiteCopy((await getLocale()) as Locale),
    // Client notes 2026-10-04 (part 3) — therapists each held package covers.
    fetchPackageSections(),
  ]);

  const cards: PractitionerCardData[] = practitioners.map((p) => cardFromListItem(p));

  const availableToday = cards.filter((c) => c.availability === "today").slice(0, 3);
  // `id` keys the list; `title` is the translated heading. Keeping them apart
  // means React keys stay stable when the language changes.
  const sections = [
    { id: "top", title: t("sectionTopPractitioners"), items: cards.slice(0, 3) },
    // PRD §8.1 — the patient's own assistant matches. Rendered by
    // RecommendedSection, always (it hides itself when it has nothing, and it
    // is also what claims a match a guest took before signing up); `items`
    // here is its fallback, the next-best rated, until they take the assistant.
    { id: "recommended", title: t("sectionRecommended"), items: cards.slice(3, 6) },
    ...(availableToday.length
      ? [{ id: "availableToday", title: t("sectionAvailableToday"), items: availableToday }]
      : []),
  ].filter((s) => s.id === "recommended" || s.items.length > 0);

  return (
    <div className="min-h-screen bg-background">
      {/* The same banner as the public homepage — rotating video, the same
          size, the same search bar, and the treatment cards right below it
          (client request, 2026-09). It used to be a separate static banner. */}
      <Hero copy={copy} />
      <DomainsCarousel copy={copy} />

      {/* Body — main column + sidebar */}
      <div className={`${PAGE_CONTAINER} py-8 md:py-12`}>
        <div className="flex flex-col gap-8 lg:flex-row lg:gap-10">
          {/* Main column (right in RTL) */}
          <div className="flex flex-1 flex-col gap-10 min-w-0">
            {/* A package holder sees first where they can use it. */}
            <PackagePractitioners sections={packageSections} />
            {cards.length === 0 && matches.length === 0 ? (
              <p className="text-[16px] text-muted-foreground">{t("noPractitioners")}</p>
            ) : (
              sections.map((section) =>
                section.id === "recommended" ? (
                  <RecommendedSection
                    key={section.id}
                    title={section.title}
                    initialMatches={matches}
                    fallback={section.items}
                  />
                ) : (
                  <section key={section.id}>
                    <h2 className="mb-5 text-[20px] font-medium text-black md:text-[22px]">{section.title}</h2>
                    <div className={CARD_GRID_WITH_SIDEBAR}>
                      {section.items.map((p) => (
                        <PractitionerCard key={`${section.id}-${p.id}`} practitioner={p} />
                      ))}
                    </div>
                  </section>
                )
              )
            )}
          </div>

          {/* Sidebar (left in RTL) */}
          <aside className="flex w-full shrink-0 flex-col gap-6 lg:w-[346px]">
            <WalletCard
              treatmentsBalance={wallet.treatmentsBalance}
              creditBalance={wallet.activeBalance}
            />
            {/* Client notes 2026-10-04 — which packages, not just a count. */}
            <HeldPackages />
            <RecentMessages conversations={conversations} />
          </aside>
        </div>
      </div>
    </div>
  );
}
