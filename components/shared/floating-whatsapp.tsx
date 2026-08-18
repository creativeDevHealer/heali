"use client";

import { MessageCircle } from "lucide-react";
import { useTranslations } from "next-intl";

/**
 * Floating WhatsApp support button — patient notes #1.
 *
 * Renders on every screen and is the single entry point to Heali support. It
 * replaces the "בואו נדבר" page, the nav link to it, and the "Talk to Us"
 * homepage section, all of which are removed by the same note.
 *
 * Renders nothing when NEXT_PUBLIC_WHATSAPP_NUMBER is unset — the business
 * number is still an open item with the client, and a button that opens a chat
 * with nobody is worse than no button.
 */
export function FloatingWhatsApp() {
  const t = useTranslations("sharedUi");
  const raw = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER;
  if (!raw) return null;

  // wa.me wants digits only — no +, spaces or dashes.
  const number = raw.replace(/\D/g, "");
  if (!number) return null;

  return (
    <a
      href={`https://wa.me/${number}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("whatsappAriaLabel")}
      title={t("whatsappTitle")}
      // Pinned to the visual left with the logical `start-*` so it mirrors
      // correctly if the layout direction ever changes.
      className="fixed bottom-6 start-6 z-50 flex size-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#25D366]/40"
    >
      <MessageCircle className="size-7" />
    </a>
  );
}
