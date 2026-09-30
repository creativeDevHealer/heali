"use client";

import { useEffect, useRef } from "react";

/**
 * The reading guide — a horizontal band that follows the pointer so the eye
 * can keep its line. Moved by writing the style directly on pointermove rather
 * than through React state: it runs on every mouse movement and nothing else
 * on the page needs to re-render for it.
 *
 * Pointer-events are off, so it never gets in the way of a click. Exempt from
 * the text-size zoom, which would otherwise scale its position.
 */
export function ReadingGuide() {
  const bandRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const band = bandRef.current;
      if (!band) return;
      band.style.transform = `translateY(${event.clientY - 6}px)`;
      band.style.opacity = "1";
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  return (
    <div
      ref={bandRef}
      aria-hidden
      data-a11y-exempt
      className="pointer-events-none fixed inset-x-0 top-0 z-[90] h-3 border-y-2 border-black bg-[#ffbf00]/60 opacity-0"
    />
  );
}
