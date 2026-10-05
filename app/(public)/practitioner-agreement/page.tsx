import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { LegalDocumentView } from "@/components/shared/legal-document";
import { LEGAL_DOCUMENTS } from "@/lib/legal/documents";
import { PageContainer } from "@/components/shared/page-container";

const doc = LEGAL_DOCUMENTS.therapistAgreement;

export async function generateMetadata(): Promise<Metadata> {
  return { title: `${doc.title} | Heali` };
}

export default async function Page() {
  const t = await getTranslations("legal");
  const locale = await getLocale();

  return (
    // The site container with a start-aligned reading column. A <div>: the
    // layout already provides the page's <main>.
    <PageContainer narrow className="py-12 md:py-16">
      <LegalDocumentView doc={doc} notice={locale === "en" ? t("hebrewOnly") : undefined} />
    </PageContainer>
  );
}
