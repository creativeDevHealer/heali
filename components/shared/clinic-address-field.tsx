"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MapPin, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { searchAddresses, resolveAddressSelection } from "@/lib/maps/actions";

/**
 * One clinic address — therapist note #7.
 *
 * The note asks for two things: the address comes from Google Maps rather than
 * free text, and only the city is required (street optional).
 *
 * Two modes, decided by whether the Places key is configured on the server:
 *
 *  - Google mode: one search box. Typing queries Places (Israel only), picking
 *    a suggestion fills city and street from the place's address components,
 *    and the result is shown as a confirmed line with a clear button. The
 *    therapist never types a raw address, so what gets stored is always real.
 *
 *  - Fallback mode: the original pair of fields — city picked from the static
 *    Israeli city list, street as free text. The Places key is still
 *    outstanding with the client, so this is what runs today; the component is
 *    shaped so nothing changes for callers when the key lands.
 *
 * Either way `street` may come back empty, and callers must treat it as
 * optional.
 */

export interface ClinicAddressValue {
  city: string;
  street: string;
}

interface ClinicAddressFieldProps {
  value: ClinicAddressValue;
  onChange: (patch: Partial<ClinicAddressValue>) => void;
  /** City list used when Places is unavailable. */
  fallbackCities: readonly string[];
  /** Cities already claimed by the practitioner's other clinics. */
  excludeCities?: readonly string[];
  /** Id for the first focusable input, so an outer <label> can point at it. */
  inputId?: string;
  cityPlaceholder: string;
  streetPlaceholder: string;
}

/**
 * Session token for one autocomplete → details pair.
 *
 * Google bills the keystrokes and the follow-up details call as a single
 * session when they share a token. `crypto.randomUUID` is available in every
 * browser this app supports, and the fallback only has to be unique, not
 * cryptographically strong.
 */
function newSessionToken(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function ClinicAddressField({
  value,
  onChange,
  fallbackCities,
  excludeCities = [],
  inputId,
  cityPlaceholder,
  streetPlaceholder,
}: ClinicAddressFieldProps) {
  const t = useTranslations("sharedUi.address");
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [sessionToken, setSessionToken] = useState(newSessionToken);
  const [isResolving, setIsResolving] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Debounced so a fast typist costs one lookup, not one per character.
  const [debouncedQuery, setDebouncedQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const { data } = useQuery({
    queryKey: ["address-suggestions", debouncedQuery, sessionToken],
    queryFn: () => searchAddresses(debouncedQuery, sessionToken),
    // An empty query still runs once: its answer carries `configured`, which is
    // what decides between Google mode and the static-list fallback. Without
    // it the field would have to guess before the therapist types anything.
    staleTime: 60 * 1000,
  });

  // Undefined until the first response lands. Treating "unknown" as Google mode
  // would flash the search box and then swap it for two different fields, so
  // the fallback holds the screen until the server has actually answered.
  const isGoogleMode = data?.configured ?? false;
  const suggestions = data?.suggestions ?? [];

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handlePick = async (placeId: string) => {
    setIsOpen(false);
    setIsResolving(true);
    try {
      const resolved = await resolveAddressSelection(placeId, sessionToken);
      if (resolved) {
        onChange({ city: resolved.city, street: resolved.street });
        setQuery("");
      }
    } finally {
      setIsResolving(false);
      // The session ends with the details call, so the next lookup starts a new one.
      setSessionToken(newSessionToken());
    }
  };

  const clearSelection = () => {
    onChange({ city: "", street: "" });
    setQuery("");
  };

  // ── Fallback: static city list + free-text street ────────────────────────
  const cityMatches = useMemo(() => {
    if (isGoogleMode) return [];
    const input = value.city.trim();
    if (!input) return [];
    return fallbackCities
      .filter((c) => c.includes(input) && !excludeCities.includes(c))
      .slice(0, 8);
  }, [isGoogleMode, value.city, fallbackCities, excludeCities]);

  if (!isGoogleMode) {
    const showCityDropdown = isOpen && cityMatches.length > 0 && cityMatches[0] !== value.city;
    return (
      <div ref={containerRef} className="flex flex-col gap-2">
        <div className="relative">
          <Input
            id={inputId}
            value={value.city}
            onChange={(e) => {
              onChange({ city: e.target.value });
              setIsOpen(true);
            }}
            onFocus={() => setIsOpen(true)}
            placeholder={cityPlaceholder}
            autoComplete="off"
          />
          {showCityDropdown && (
            <div className="absolute z-20 top-full mt-1 w-full max-h-[200px] overflow-y-auto rounded-[10px] border border-border bg-white shadow-lg">
              {cityMatches.map((city) => (
                <button
                  key={city}
                  type="button"
                  onClick={() => {
                    onChange({ city });
                    setIsOpen(false);
                  }}
                  className="w-full px-4 py-2.5 text-start text-[14px] transition-colors hover:bg-muted/10"
                >
                  {city}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* #7 — street is optional; the label says so rather than leaving the
            therapist to discover it by submitting. */}
        <Input
          value={value.street}
          onChange={(e) => onChange({ street: e.target.value })}
          placeholder={`${streetPlaceholder} (${t("optional")})`}
          autoComplete="off"
        />
      </div>
    );
  }

  // ── Google mode: pick from suggestions, never type the address ───────────
  if (value.city) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-[10px] border border-border-input bg-muted/30 px-3 py-2.5">
        <span className="flex min-w-0 items-center gap-2 text-[14px] text-black">
          <MapPin className="size-4 shrink-0 text-primary" />
          <span className="truncate">
            {value.street ? `${value.city} - ${value.street}` : value.city}
          </span>
        </span>
        <button
          type="button"
          onClick={clearSelection}
          className="shrink-0 text-muted-foreground transition-colors hover:text-destructive"
          aria-label={t("clearAddress")}
        >
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative">
      <Input
        id={inputId}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        placeholder={t("searchPlaceholder")}
        autoComplete="off"
        disabled={isResolving}
      />
      {isOpen && suggestions.length > 0 && (
        <div className="absolute z-20 top-full mt-1 w-full max-h-[240px] overflow-y-auto rounded-[10px] border border-border bg-white shadow-lg">
          {suggestions.map((suggestion) => (
            <button
              key={suggestion.placeId}
              type="button"
              onClick={() => handlePick(suggestion.placeId)}
              className="flex w-full flex-col gap-0.5 px-4 py-2.5 text-start transition-colors hover:bg-muted/10"
            >
              <span className="text-[14px] text-black">{suggestion.primary}</span>
              {suggestion.secondary && (
                <span className="text-[12px] text-muted-foreground">{suggestion.secondary}</span>
              )}
            </button>
          ))}
        </div>
      )}
      <p className="mt-1 text-[12px] text-muted-foreground">{t("cityRequiredStreetOptional")}</p>
    </div>
  );
}
