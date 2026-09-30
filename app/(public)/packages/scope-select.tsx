"use client";

import { useTranslations } from "next-intl";
import {
  SCOPE_ALL,
  parseScope,
  scopeForDomain,
  scopeForSpecialty,
  type ScopeOptionGroup,
} from "./constants";

/**
 * The field a "customer chooses" package (the Starter package) is bought for —
 * Heali All, a whole treatment type, or one specialty (client, 2026-09-14).
 *
 * Shared by checkout and by the wallet's package conversion, which snapshots a
 * "customer chooses" target exactly the way checkout does.
 */
export function ScopeSelect({
  id,
  value,
  onChange,
  options,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: ScopeOptionGroup[];
}) {
  const t = useTranslations("packages");
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-12 w-full rounded-[10px] border border-border-input bg-white px-3 text-[15px] text-foreground"
    >
      <option value="" disabled>
        {t("scopePlaceholder")}
      </option>
      <option value={SCOPE_ALL}>{t("scopeAll")}</option>
      {options.map((group) => (
        <optgroup key={group.domainId} label={group.domainName}>
          <option value={scopeForDomain(group.domainId)}>
            {t("scopeWholeDomain", { domain: group.domainName })}
          </option>
          {group.specialties.map((s) => (
            <option key={s.id} value={scopeForSpecialty(s.id)}>
              {s.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/**
 * The chosen field as the buyer reads it in a summary. A short scan of the
 * options, cheap enough to redo on every render.
 */
export function useScopeLabel(scope: string, options: ScopeOptionGroup[]): string {
  const t = useTranslations("packages");
  if (!scope) return "";
  const parsed = parseScope(scope);
  if (!parsed) return "";
  if (parsed.kind === "all") return t("scopeAll");
  for (const group of options) {
    if (parsed.kind === "domain" && group.domainId === parsed.id) {
      return t("scopeWholeDomain", { domain: group.domainName });
    }
    const specialty =
      parsed.kind === "specialty" ? group.specialties.find((s) => s.id === parsed.id) : undefined;
    if (specialty) return specialty.name;
  }
  return "";
}
