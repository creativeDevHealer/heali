import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Cake, PartyPopper, Send } from "lucide-react";
import { fetchOrgDashboard } from "../actions";
import { fetchUpcomingEvents } from "./events";

/**
 * Home panel — B2B notes #19–#24.
 *
 * Answers "what's the current state?" with three figures and the events
 * widget. A new account shows zeros rather than being hidden (#20), and the
 * empty-state hint is personalised with the headcount given at signup (#21).
 */
export default async function BusinessHomePage() {
  const t = await getTranslations("business.dashboard");
  const [stats, events] = await Promise.all([fetchOrgDashboard(), fetchUpcomingEvents()]);
  if (!stats) return null;

  const isEmpty = stats.employeeCount === 0;

  const cards = [
    { label: t("home.statEmployeesAdded"), value: stats.employeeCount },
    { label: t("home.statGiftsSent"), value: stats.giftsSent },
    { label: t("home.statEmployeesBooked"), value: stats.employeesWhoBooked },
  ];

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-[28px] font-semibold text-foreground md:text-[34px]">{t("nav.home")}</h1>
        {isEmpty && (
          <p className="mt-1 text-[15px] text-muted-foreground">
            {stats.statedEmployeeCount
              ? t("home.emptyWithCount", { count: stats.statedEmployeeCount })
              : t("home.emptyNoCount")}
          </p>
        )}
      </div>

      {/* #19 — three stat cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        {cards.map((card) => (
          <div key={card.label} className="rounded-[14px] border border-border bg-white p-5">
            <p className="text-[32px] font-semibold tabular-nums text-foreground">{card.value}</p>
            <p className="mt-1 text-[14px] text-muted-foreground">{card.label}</p>
          </div>
        ))}
      </div>

      {/* #22 / #23 — this month's events. Each card is its own sending
          occasion, and an employee with both appears in both (#24). */}
      <section className="flex flex-col gap-4">
        <h2 className="text-[20px] font-medium text-foreground">{t("home.eventsTitle")}</h2>
        {/* #95 — the types are admin-defined, so the cards come from the
            buckets rather than a hard-coded pair. Their labels are admin-written
            copy already resolved in the reader's language. */}
        <div className="grid gap-4 sm:grid-cols-2">
          {events.buckets.map((bucket) => (
            <EventCard
              key={bucket.key}
              Icon={bucket.key === "anniversary" ? PartyPopper : Cake}
              title={bucket.label}
              count={bucket.count}
              href={`/business/send?event=${encodeURIComponent(bucket.key)}`}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

async function EventCard({
  Icon,
  title,
  count,
  href,
}: {
  Icon: React.ComponentType<{ className?: string }>;
  title: string;
  count: number;
  href: string;
}) {
  const t = await getTranslations("business.dashboard");

  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-border bg-white p-5">
      <div className="flex items-center gap-2">
        <Icon className="size-5 text-primary" />
        <h3 className="text-[16px] font-medium text-foreground">{title}</h3>
      </div>
      {count > 0 ? (
        <>
          <p className="text-[15px] text-muted-foreground">
            {t("home.employeeCount", { count })}
          </p>
          {/* #23 — opens the wizard already filtered to this month and this
              event, with the relevant employees pre-selected. */}
          <Link
            href={href}
            className="flex h-[40px] w-fit items-center gap-2 rounded-[8px] bg-accent px-4 text-[14px] font-medium text-[#102424]"
          >
            <Send className="size-3.5" />
            {t("sendGift")}
          </Link>
        </>
      ) : (
        // #22 — the card stays visible with an empty state rather than hiding.
        <p className="text-[15px] text-muted-foreground">{t("home.noEvents")}</p>
      )}
    </div>
  );
}
