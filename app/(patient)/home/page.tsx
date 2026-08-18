import Link from "next/link";
import Image from "next/image";
import { getLocale, getTranslations } from "next-intl/server";
import { Coins, ChevronLeft } from "lucide-react";
import { HeroSearch } from "@/components/shared/hero-search";
import { PractitionerCard, type PractitionerCardData } from "@/components/shared/practitioner-card";
import { searchPractitioners } from "@/app/(public)/discovery/actions";
import { fetchActiveCreditBalance } from "@/app/(public)/practitioners/[id]/book/actions";
import { fetchConversations, type ConversationListItem } from "@/lib/messaging/actions";

/** BCP-47 tag for the active UI language, used for every date and number here. */
function intlLocale(locale: string) {
  return locale === "he" ? "he-IL" : "en-GB";
}

async function WalletCard({ balance }: { balance: number }) {
  const t = await getTranslations("patient.home");
  // The card heading is the same label as the page it links to.
  const tWallet = await getTranslations("patient.wallet");
  const locale = await getLocale();

  return (
    <Link
      href="/wallet"
      className="flex flex-col items-end gap-2 rounded-[10px] bg-white px-[13px] py-[18px] shadow-[0px_2px_8px_rgba(0,0,0,0.12)]"
    >
      <p className="text-[18px] font-medium text-black">{tWallet("title")}</p>
      <div className="flex items-center gap-[6px]">
        <span className="text-[16px] text-black">
          {t("walletAvailable", { amount: balance.toLocaleString(intlLocale(locale)) })}
        </span>
        <Coins className="size-[20px] text-accent" />
      </div>
      <p className="text-[14px] font-light text-muted-foreground">
        {balance > 0 ? t("walletHint") : t("walletEmptyHint")}
      </p>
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
  // Real data — top-rated approved practitioners, the patient's wallet balance,
  // and their recent conversations. Empty states render when there's nothing yet.
  const [{ practitioners }, balance, conversations] = await Promise.all([
    searchPractitioners({ limit: 9, sortBy: "rating" }),
    fetchActiveCreditBalance(),
    fetchConversations(),
  ]);

  const cards: PractitionerCardData[] = practitioners.map((p) => ({
    id: p.id,
    name: p.name,
    domain: p.domainNames[0] ?? "",
    price: p.price,
    city: p.city,
    rating: p.rating,
    reviews: p.reviews,
    availability: p.availability,
    bio: p.bio,
    image: p.image,
  }));

  const availableToday = cards.filter((c) => c.availability === "today").slice(0, 3);
  // `id` keys the list; `title` is the translated heading. Keeping them apart
  // means React keys stay stable when the language changes.
  const sections = [
    { id: "top", title: t("sectionTopPractitioners"), items: cards.slice(0, 3) },
    { id: "recommended", title: t("sectionRecommended"), items: cards.slice(3, 6) },
    ...(availableToday.length
      ? [{ id: "availableToday", title: t("sectionAvailableToday"), items: availableToday }]
      : []),
  ].filter((s) => s.items.length > 0);

  return (
    <div className="min-h-screen bg-background">
      {/* Hero */}
      <section
        className="relative bg-primary"
        style={{ backgroundImage: "url('/images/patient-hero-bg.svg')", backgroundSize: "100% 100%" }}
      >
        <div className="mx-auto max-w-[1440px] px-4 md:px-[50px] py-16 md:py-[110px]">
          <div className="mx-auto flex max-w-[900px] flex-col items-center gap-[45px]">
            <div className="flex flex-col items-center gap-4 text-center">
              <h1 className="text-[32px] font-bold leading-none text-white md:text-[48px] lg:text-[64px]">
                {t.rich("heroTitle", {
                  accent: (chunks) => <span className="text-accent">{chunks}</span>,
                })}
              </h1>
              <p className="max-w-[709px] text-[16px] font-light leading-[1.3] text-white md:text-[20px]">
                {t("heroSubtitle")}
              </p>
            </div>
            <HeroSearch />
          </div>
        </div>
      </section>

      {/* Body — main column + sidebar */}
      <div className="mx-auto max-w-[1340px] px-4 md:px-[50px] py-8 md:py-12">
        <div className="flex flex-col gap-8 lg:flex-row lg:gap-10">
          {/* Main column (right in RTL) */}
          <div className="flex flex-1 flex-col gap-10 min-w-0">
            {sections.length === 0 ? (
              <p className="text-[16px] text-muted-foreground">{t("noPractitioners")}</p>
            ) : (
              sections.map((section) => (
                <section key={section.id}>
                  <h2 className="mb-5 text-[20px] font-medium text-black md:text-[22px]">{section.title}</h2>
                  <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                    {section.items.map((p) => (
                      <PractitionerCard key={`${section.id}-${p.id}`} practitioner={p} />
                    ))}
                  </div>
                </section>
              ))
            )}
          </div>

          {/* Sidebar (left in RTL) */}
          <aside className="flex w-full shrink-0 flex-col gap-6 lg:w-[346px]">
            <WalletCard balance={balance} />
            <RecentMessages conversations={conversations} />
          </aside>
        </div>
      </div>

      {/* Help CTA */}
    </div>
  );
}
