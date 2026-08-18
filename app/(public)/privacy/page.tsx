import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("contentPages.privacy");
  return { title: t("metaTitle") };
}

export default async function PrivacyPage() {
  const t = await getTranslations("contentPages.privacy");

  return (
    <main className="mx-auto max-w-[800px] px-4 py-16">
      <h1 className="text-[28px] font-bold text-black mb-4">{t("title")}</h1>
      <p className="text-[15px] text-muted-foreground leading-7">
        {t("notice")}{" "}
        <a href="mailto:info@heali.co.il" className="text-primary underline">
          info@heali.co.il
        </a>
        .
      </p>
    </main>
  );
}
