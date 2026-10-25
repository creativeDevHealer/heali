"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  Accessibility,
  CirclePause,
  Contrast,
  Droplet,
  LetterText,
  Link as LinkIcon,
  Minus,
  MousePointer2,
  Plus,
  RotateCcw,
  ScanLine,
  Space,
  SunMoon,
  Type,
  UnfoldVertical,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ReadingGuide } from "./reading-guide";
import {
  DEFAULT_A11Y_PREFS,
  FONT_SCALE_STEP,
  MAX_FONT_SCALE,
  MIN_FONT_SCALE,
  parseA11yPrefs,
  readA11yRaw,
  subscribeToA11y,
  writeA11yPrefs,
  type A11yContrast,
  type A11yPrefs,
} from "./preferences";

type BooleanPref = {
  [K in keyof A11yPrefs]: A11yPrefs[K] extends boolean ? K : never;
}[keyof A11yPrefs];

const TOGGLES: { key: BooleanPref; labelKey: string; icon: LucideIcon }[] = [
  { key: "letterSpacing", labelKey: "letterSpacing", icon: LetterText },
  { key: "wordSpacing", labelKey: "wordSpacing", icon: Space },
  { key: "lineHeight", labelKey: "lineHeight", icon: UnfoldVertical },
  { key: "readableFont", labelKey: "readableFont", icon: Type },
  { key: "highlightLinks", labelKey: "highlightLinks", icon: LinkIcon },
  { key: "readingGuide", labelKey: "readingGuide", icon: ScanLine },
  { key: "bigCursor", labelKey: "bigCursor", icon: MousePointer2 },
  { key: "stopMotion", labelKey: "stopMotion", icon: CirclePause },
];

const CONTRAST_MODES: { value: Exclude<A11yContrast, "none">; labelKey: string; icon: LucideIcon }[] = [
  { value: "high", labelKey: "highContrast", icon: Contrast },
  { value: "inverted", labelKey: "invertedContrast", icon: SunMoon },
  { value: "grayscale", labelKey: "grayscale", icon: Droplet },
];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The accessibility menu — the "accessibility icon" the statement (16.09.2026)
 * describes: a floating button on every screen that opens the adjustments, with
 * a reset, and Esc to leave it.
 *
 * Keyboard: the launcher is a real button; while the panel is open focus is
 * trapped inside it (Tab / Shift+Tab wrap), Esc closes it and focus returns to
 * the launcher.
 *
 * Position: the bottom corners already belong to the WhatsApp button (start)
 * and the Heali assistant (end), so this sits directly above WhatsApp, centred
 * on the same axis. Logical `start-*` keeps it on the correct side in both
 * Hebrew (RTL) and English (LTR).
 */
export function AccessibilityMenu() {
  const t = useTranslations("sitePlus.a11y");
  const raw = useSyncExternalStore(subscribeToA11y, readA11yRaw, () => null);
  const prefs = useMemo(() => parseA11yPrefs(raw), [raw]);
  const [open, setOpen] = useState(false);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const update = (patch: Partial<A11yPrefs>) => writeA11yPrefs({ ...prefs, ...patch });

  const close = useCallback(() => {
    setOpen(false);
    launcherRef.current?.focus();
  }, []);

  // Focus moves into the panel when it opens.
  useEffect(() => {
    if (!open) return;
    const first = panelRef.current?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
  }, [open]);

  const onPanelKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "Tab" || !panelRef.current) return;
    const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const scalePercent = Math.round(prefs.fontScale * 100);
  const changeScale = (direction: 1 | -1) => {
    const next = Math.round((prefs.fontScale + direction * FONT_SCALE_STEP) * 10) / 10;
    update({ fontScale: Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, next)) });
  };

  const isDefault = raw === null || JSON.stringify(prefs) === JSON.stringify(DEFAULT_A11Y_PREFS);

  return (
    <>
      {prefs.readingGuide && <ReadingGuide />}

      <button
        ref={launcherRef}
        type="button"
        data-a11y-exempt
        onClick={() => (open ? close() : setOpen(true))}
        aria-label={t("open")}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t("open")}
        // Client notes 2026-10-25 — at bottom-24 the launcher floated over form
        // fields mid-screen on phones. It now sits in the bottom corner (the
        // WhatsApp button it used to clear isn't rendered), smaller on phones;
        // the assistant launcher holds the opposite corner.
        className="fixed bottom-4 start-4 z-50 flex size-11 items-center justify-center rounded-full bg-primary text-white shadow-lg transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/30 md:bottom-6 md:start-6 md:size-12"
      >
        <Accessibility className="size-6 md:size-7" aria-hidden />
      </button>

      {open && (
        <>
          {/* Click-away layer; transparent so the page stays visible while
              the visitor tries each setting. */}
          <div data-a11y-exempt aria-hidden className="fixed inset-0 z-[70]" onClick={close} />
          <div
            ref={panelRef}
            data-a11y-exempt
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onKeyDown={onPanelKeyDown}
            className="fixed bottom-20 start-4 z-[71] flex max-h-[calc(100dvh-7rem)] w-[340px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[16px] border border-border bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <h2 id={titleId} className="text-[18px] font-semibold text-foreground">
                {t("title")}
              </h2>
              <button
                type="button"
                onClick={close}
                aria-label={t("close")}
                className="rounded-full p-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>

            <div className="flex flex-col gap-4 overflow-y-auto p-4">
              {/* Text size */}
              <div className="flex items-center justify-between gap-3 rounded-[12px] bg-[#f4f7f7] px-3 py-2.5">
                <span className="text-[14px] font-medium text-foreground">{t("textSize")}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => changeScale(-1)}
                    disabled={prefs.fontScale <= MIN_FONT_SCALE}
                    aria-label={t("decreaseText")}
                    className="flex size-9 items-center justify-center rounded-full border border-border bg-white text-foreground transition-colors hover:border-primary disabled:opacity-40"
                  >
                    <Minus className="size-4" aria-hidden />
                  </button>
                  <span aria-live="polite" className="w-12 text-center text-[14px] tabular-nums text-foreground">
                    {t("percent", { value: scalePercent })}
                  </span>
                  <button
                    type="button"
                    onClick={() => changeScale(1)}
                    disabled={prefs.fontScale >= MAX_FONT_SCALE}
                    aria-label={t("increaseText")}
                    className="flex size-9 items-center justify-center rounded-full border border-border bg-white text-foreground transition-colors hover:border-primary disabled:opacity-40"
                  >
                    <Plus className="size-4" aria-hidden />
                  </button>
                </div>
              </div>

              {/* Colour modes — one at a time; pressing the active one again
                  turns it off, as the statement describes. */}
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-[13px] font-medium text-muted-foreground">{t("colorModes")}</legend>
                <div className="grid grid-cols-3 gap-2">
                  {CONTRAST_MODES.map(({ value, labelKey, icon: Icon }) => {
                    const active = prefs.contrast === value;
                    return (
                      <OptionButton
                        key={value}
                        active={active}
                        label={t(labelKey)}
                        icon={Icon}
                        onClick={() => update({ contrast: active ? "none" : value })}
                      />
                    );
                  })}
                </div>
              </fieldset>

              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-[13px] font-medium text-muted-foreground">{t("adjustments")}</legend>
                <div className="grid grid-cols-2 gap-2">
                  {TOGGLES.map(({ key, labelKey, icon: Icon }) => (
                    <OptionButton
                      key={key}
                      active={prefs[key]}
                      label={t(labelKey)}
                      icon={Icon}
                      onClick={() => update({ [key]: !prefs[key] } as Partial<A11yPrefs>)}
                    />
                  ))}
                </div>
              </fieldset>

              <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
                <Link
                  href="/accessibility"
                  onClick={() => setOpen(false)}
                  className="text-[14px] text-primary underline underline-offset-2"
                >
                  {t("statement")}
                </Link>
                <button
                  type="button"
                  onClick={() => writeA11yPrefs(null)}
                  disabled={isDefault}
                  className="flex items-center gap-1.5 rounded-[8px] border border-border px-3 py-1.5 text-[14px] text-foreground transition-colors hover:border-primary disabled:opacity-40"
                >
                  <RotateCcw className="size-4" aria-hidden />
                  {t("reset")}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function OptionButton({
  active,
  label,
  icon: Icon,
  onClick,
}: {
  active: boolean;
  label: string;
  icon: LucideIcon;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-[12px] border px-2 py-2 text-center text-[13px] leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        active
          ? "border-primary bg-primary text-white"
          : "border-border bg-white text-foreground hover:border-primary/50"
      )}
    >
      <Icon className="size-5" aria-hidden />
      {label}
    </button>
  );
}
