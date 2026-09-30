"use client";

import { useTranslations } from "next-intl";

export const MAIN_CONTENT_ID = "main-content";

/**
 * "Skip to main content" — the first focusable element on every page, as the
 * accessibility statement promises ("skipping directly to the main content").
 *
 * Invisible until it receives keyboard focus. Every route group's layout
 * renders its content in a <main>, so the target is resolved when the link is
 * used: an element with id="main-content" if a page provides one, otherwise the
 * first <main>. It is made focusable on the spot (tabindex=-1) so the next Tab
 * continues from the content instead of from the top of the page.
 */
export function SkipLink() {
  const t = useTranslations("sitePlus");

  const onClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const target =
      document.getElementById(MAIN_CONTENT_ID) ?? document.querySelector<HTMLElement>("main");
    if (!target) return;
    event.preventDefault();
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  };

  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      onClick={onClick}
      data-a11y-exempt
      className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:start-3 focus:z-[100] focus:rounded-[10px] focus:bg-primary focus:px-4 focus:py-3 focus:text-[15px] focus:font-medium focus:text-white focus:shadow-lg focus:outline-none focus:ring-4 focus:ring-accent"
    >
      {t("skipToContent")}
    </a>
  );
}
