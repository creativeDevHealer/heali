import Link from "next/link";
import { getTranslations } from "next-intl/server";

export default async function NotFound() {
  const t = await getTranslations("errors");

  return (
    // No `dir` here — the root <html> already carries the viewer's direction.
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="text-center">
        <h1 className="text-[64px] font-bold text-primary mb-2">404</h1>
        <h2 className="text-[24px] font-semibold text-black mb-2">{t("notFound")}</h2>
        <p className="text-[16px] text-muted-foreground mb-6">{t("notFoundDescription")}</p>
        <Link
          href="/"
          className="inline-flex h-[44px] items-center justify-center rounded-[8px] bg-accent px-6 text-[16px] text-black"
        >
          {t("backHome")}
        </Link>
      </div>
    </div>
  );
}
