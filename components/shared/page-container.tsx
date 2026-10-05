import { cn } from "@/lib/utils";

/**
 * One page grid for the whole site (client notes 2026-10-04 §6 — every page
 * used its own max-width, side padding and card gaps).
 *
 * The Figma frame is 1440px wide with 60px side margins, so the container is
 * 1440px *including* its gutter: content is 1320px wide at 1440 and the edges
 * line up with the header logo and the footer on every page.
 *
 * The class strings are exported for the few places that can't take a
 * component (a section with a full-bleed background, a header bar).
 */

/** Side gutter — header, footer and every page body share it. */
export const PAGE_GUTTER = "px-4 md:px-[40px] xl:px-[60px]";

/** The page container: centred, 1440px max, gutter included. */
export const PAGE_CONTAINER = "mx-auto w-full max-w-[1440px] px-4 md:px-[40px] xl:px-[60px]";

/** Vertical padding of a page body (not of homepage sections). */
export const PAGE_BODY_Y = "py-6 md:py-10";

/**
 * Vertical padding of a homepage-style section.
 */
export const SECTION_Y = "py-10 md:py-16";

/**
 * A narrow column (forms, lists, reading text) inside the container. It sits
 * at the reading start — the right edge in Hebrew — so page titles start at
 * the same line as on full-width pages instead of jumping inwards.
 */
export const NARROW_COLUMN = "w-full max-w-[900px] me-auto";

/** Column and row gaps shared by every card grid (Figma: 20–24px / 40px). */
const CARD_GAPS = "gap-5 md:gap-x-6 md:gap-y-10";

/** Practitioner / package cards across the full container: 1 → 2 → 3 → 4. */
export const CARD_GRID = `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 ${CARD_GAPS}`;

/** The same cards beside a sidebar (discovery filters, home widgets): 1 → 2 → 3. */
export const CARD_GRID_WITH_SIDEBAR = `grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 ${CARD_GAPS}`;

/** Article cards are narrower (Figma: 5 per row at 1440): 1 → 2 → 3 → 4 → 5. */
export const ARTICLE_GRID = `grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 ${CARD_GAPS}`;

type ContainerTag = "div" | "section" | "main" | "header" | "footer" | "article";

/**
 * The page container as a component. `narrow` adds the start-aligned reading
 * column; `bodyY` adds the standard page-body vertical padding.
 */
export function PageContainer({
  as: Tag = "div",
  narrow = false,
  bodyY = false,
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  as?: ContainerTag;
  narrow?: boolean;
  bodyY?: boolean;
}) {
  return (
    <Tag className={cn(PAGE_CONTAINER, bodyY && PAGE_BODY_Y, className)} {...props}>
      {narrow ? <div className={NARROW_COLUMN}>{children}</div> : children}
    </Tag>
  );
}
