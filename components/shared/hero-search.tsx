"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Sparkles, WandSparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { fetchSearchSuggestions, type SearchSuggestion } from "@/lib/search/actions";

/**
 * The homepage search bar — patient note P4.
 *
 * It was a link that dumped you on /discovery. Now it's a real input:
 * suggestions appear as you type, and picking one (or pressing Enter) lands on
 * /discovery already filtered — by treatment type or specialty when that's what
 * was picked, by free text otherwise.
 */
export function HeroSearch() {
  const router = useRouter();
  const t = useTranslations("search");
  const [value, setValue] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);

  const query = value.trim();
  const { data: suggestions = [] } = useQuery({
    queryKey: ["search-suggestions", query],
    queryFn: () => fetchSearchSuggestions(query),
    // Two characters is where suggestions stop being noise.
    enabled: query.length >= 2,
  });

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const visible = useMemo(() => suggestions.slice(0, 8), [suggestions]);

  const go = (suggestion?: SearchSuggestion) => {
    const params = new URLSearchParams();
    if (suggestion?.kind === "domain") params.set("domainId", suggestion.id);
    else if (suggestion?.kind === "specialty") params.set("specialtyId", suggestion.id);
    else if (suggestion) params.set("search", suggestion.label);
    else if (query) params.set("search", query);

    setIsOpen(false);
    router.push(`/discovery${params.size > 0 ? `?${params}` : ""}`);
  };

  return (
    <div ref={containerRef} className="relative w-full max-w-[840px]">
      <div className="flex h-[56px] w-full items-center justify-between gap-2 overflow-hidden rounded-[10px] border border-border-input bg-white p-[10px] shadow-sm md:h-[62px]">
        {/* Input sits first in the DOM so it occupies the visual right */}
        <div className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          <Sparkles className="size-[14px] shrink-0 text-accent" />
          <input
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setIsOpen(true);
              setHighlighted(-1);
            }}
            onFocus={() => setIsOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                go(highlighted >= 0 ? visible[highlighted] : undefined);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setHighlighted((i) => Math.min(i + 1, visible.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHighlighted((i) => Math.max(i - 1, -1));
              } else if (e.key === "Escape") {
                setIsOpen(false);
              }
            }}
            placeholder={t("placeholder")}
            aria-label={t("placeholder")}
            aria-autocomplete="list"
            aria-expanded={isOpen && visible.length > 0}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-[#b0b0b0] md:text-[16px]"
          />
        </div>

        <button
          type="button"
          onClick={() => go()}
          className="flex h-full shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[8px] bg-primary px-4 text-[14px] text-white md:px-5 md:text-[16px]"
        >
          {t("cta")}
          <WandSparkles className="size-[18px]" />
        </button>
      </div>

      {isOpen && visible.length > 0 && (
        <ul className="absolute z-30 mt-1 w-full overflow-hidden rounded-[10px] border border-border-input bg-white py-1 shadow-lg">
          {visible.map((suggestion, index) => (
            <li key={`${suggestion.kind}-${suggestion.id}`}>
              <button
                type="button"
                onMouseEnter={() => setHighlighted(index)}
                onClick={() => go(suggestion)}
                className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-right text-[15px] transition-colors ${
                  highlighted === index ? "bg-muted" : "bg-white"
                }`}
              >
                <span className="shrink-0 text-[13px] text-muted-foreground">
                  {suggestion.kind === "practitioner"
                    ? t("kindPractitioner")
                    : suggestion.kind === "domain"
                      ? t("kindDomain")
                      : t("kindSpecialty")}
                </span>
                <span className="min-w-0 truncate text-foreground">{suggestion.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
