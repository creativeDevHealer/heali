import { getTranslations } from "next-intl/server";
import { PAGE_CONTAINER } from "@/components/shared/page-container";

export default async function AboutPage() {
  const t = await getTranslations("contentPages.about");

  return (
    <>
      <div className="w-full bg-primary relative overflow-hidden">
        <div className={`${PAGE_CONTAINER} py-16 md:py-24 relative`}>
          {/* Decorative circles — on the side opposite the text (Figma: left in
              Hebrew), so the logical `end` keeps them clear of it in English too. */}
          <div className="absolute end-[10%] top-1/2 -translate-y-1/2 hidden lg:block">
            <div className="relative w-[300px] h-[300px]">
              <div className="absolute left-0 top-0 size-[200px] rounded-full bg-[#2d6b5f] opacity-40" />
              <div className="absolute left-[80px] top-[40px] size-[180px] rounded-full bg-accent opacity-30" />
            </div>
          </div>

          <div className="relative z-10 flex flex-col items-start gap-6 md:gap-8 max-w-[700px] me-auto">
            <p className="text-[20px] md:text-[24px] text-white/70">{t("eyebrow")}</p>
            <h1 className="text-[40px] md:text-[60px] lg:text-[70px] font-bold text-white text-start leading-[1.1]">
              {t("title")}
            </h1>
            <div className="flex flex-col gap-4 text-[16px] md:text-[20px] text-white/80 text-start leading-relaxed">
              <p>{t("body1")}</p>
              <p>{t("body2")}</p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
