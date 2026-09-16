import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { LegalDocumentView } from "@/components/shared/legal-document";
import { LEGAL_DOCUMENTS } from "@/lib/legal/documents";

const doc = LEGAL_DOCUMENTS.therapistAgreement;

export async function generateMetadata(): Promise<Metadata> {
  return { title: `${doc.title} | Heali` };
}

export default async function Page() {
  const t = await getTranslations("legal");
  const locale = await getLocale();

  return (
    <main className="mx-auto max-w-[820px] px-4 py-12 md:py-16">
      <LegalDocumentView doc={doc} notice={locale === "en" ? t("hebrewOnly") : undefined} />
    </main>
  );
}
