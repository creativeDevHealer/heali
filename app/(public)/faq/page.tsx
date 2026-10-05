import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Faq } from "../_sections/faq";

/**
 * The FAQ on its own page — client notes 2026-10-04 §8.
 *
 * The footer's "שאלות ותשובות" link has to work from every page, but the
 * homepage section it pointed at (/#faq) can't be reached by everyone: a
 * signed-in patient or therapist asking for "/" is redirected to their own
 * home, which has no FAQ. This route is the same section, open to all.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("faq");
  return { title: `${t("title")} | Heali` };
}

export default function FaqPage() {
  return <Faq headingLevel="h1" />;
}
