import Link from "next/link";
import { getTranslations } from "next-intl/server";

/**
 * SOW §15.6 — `notFound()` from a public page (an article or a therapist that
 * no longer exists). Rendered inside the public layout, so the header and footer
 * stay and the visitor has somewhere to go; a URL that matches no route at all
 * still gets the root app/not-found.tsx.
 */
export default async function PublicNotFound() {
  const t = await getTranslations("errors");
  const tPlus = await getTranslations("contentPlus.errorPages");

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-12">
      <div className="text-center">
        <p className="mb-2 text-[64px] font-bold text-primary" aria-hidden>404</p>
        <h1 className="mb-2 text-[24px] font-semibold text-black">{t("notFound")}</h1>
        <p className="mb-6 text-[16px] text-muted-foreground">{t("notFoundDescription")}</p>
        <div className="flex flex-col items-stretch justify-center gap-3 sm:flex-row">
          <Link
            href="/"
            className="inline-flex h-[44px] items-center justify-center rounded-[8px] bg-accent px-6 text-[16px] text-black"
          >
            {t("backHome")}
          </Link>
          <Link
            href="/discovery"
            className="inline-flex h-[44px] items-center justify-center rounded-[8px] border border-border bg-white px-6 text-[16px] text-black hover:bg-[#f4f7f7]"
          >
            {tPlus("findTherapist")}
          </Link>
        </div>
      </div>
    </div>
  );
}
