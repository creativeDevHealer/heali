"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { fetchB2bSettings, localisedEventLabel } from "@/lib/settings/b2b";
import { getLocale } from "next-intl/server";
import type { Locale } from "@/i18n/request";
import { fetchMyOrg } from "../actions";

export interface EventBucket {
  key: string;
  label: string;
  count: number;
}

export interface UpcomingEvents {
  buckets: EventBucket[];
  /** Kept so existing callers reading the two original counts still work. */
  birthdays: number;
  anniversaries: number;
}

/**
 * Employees with an upcoming event this calendar month — B2B notes #22, #62,
 * #62.1 and #95.
 *
 * Event types are admin-defined (#95) rather than the two hard-coded ones, but
 * each still hangs off one of the two dates the roster stores, so adding a type
 * never requires a schema change. Matching is on the month only: HR sends the
 * same gift whether it's someone's first year or their tenth. An employee with
 * no date simply can't match (#62.1).
 */
export async function fetchUpcomingEvents(): Promise<UpcomingEvents> {
  const org = await fetchMyOrg();
  if (!org) return { buckets: [], birthdays: 0, anniversaries: 0 };

  const admin = createAdminClient();
  // The bucket labels are admin-written copy shown to whoever is signed in, so
  // they follow the UI language; an untranslated type keeps its Hebrew.
  const locale = (await getLocale()) as Locale;
  const [{ data }, settings] = await Promise.all([
    admin.from("org_employees").select("date_of_birth, start_date").eq("org_id", org.id),
    fetchB2bSettings(),
  ]);

  const month = new Date().getMonth() + 1; // 1-12
  const rows = (data ?? []) as { date_of_birth: string | null; start_date: string | null }[];

  const buckets = settings.eventTypes.map((type) => ({
    key: type.key,
    label: localisedEventLabel(type, locale),
    count: rows.filter((row) => {
      const value = type.field === "date_of_birth" ? row.date_of_birth : row.start_date;
      return Boolean(value) && new Date(value!).getMonth() + 1 === month;
    }).length,
  }));

  return {
    buckets,
    birthdays: buckets.find((b) => b.key === "birthday")?.count ?? 0,
    anniversaries: buckets.find((b) => b.key === "anniversary")?.count ?? 0,
  };
}
