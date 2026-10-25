"use client";

import { useEffect, useId, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { fetchPackageTrackOptions } from "@/app/(practitioner)/practitioner-onboarding/actions";
import {
  isPackageRelevantTo,
  offeredScopeOf,
  type TrackPackageOption,
} from "@/lib/packages/track-packages";

export const PACKAGE_TRACK_OPTIONS_KEY = ["package-track-options"];

function sameIds(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.length === b.length && a.every((id) => b.includes(id));
}

/** Heali All when the catalogue has it; otherwise the one package on offer, if only one. */
function defaultSelection(visible: readonly TrackPackageOption[]): string[] {
  const open = visible.filter((p) => p.reach === "all").map((p) => p.id);
  if (open.length > 0) return open;
  return visible.length === 1 ? [visible[0].id] : [];
}

/**
 * Which packages a packages-track request is for — client notes 2026-10-25:
 * the request must say WHICH package the therapist wants to join.
 *
 * Shown under the "join the package model" switch, on onboarding and on the
 * profile. Offers Heali All, the buyer-chooses packages, and the specialist
 * packages that match the treatment types on screen (saved or not), plus
 * anything already requested or that Heali invited them to. Starts from the
 * saved request, else the invite, else Heali All; at least one stays chosen.
 *
 * `selected` is undefined when there is nothing to choose (an empty catalogue,
 * no package fits yet, or a database before the request migration) — the
 * switch is then saved alone, as before.
 */
export function PackageTrackPicker({
  blocks,
  selected,
  onChange,
}: {
  blocks: readonly { domainId?: string | null; specialtyIds: readonly string[] }[];
  selected: string[] | undefined;
  onChange: (ids: string[] | undefined) => void;
}) {
  const t = useTranslations("packageTrack");
  const titleId = useId();
  const hintId = useId();
  const { data } = useQuery({ queryKey: PACKAGE_TRACK_OPTIONS_KEY, queryFn: fetchPackageTrackOptions });

  const offered = useMemo(() => offeredScopeOf(blocks), [blocks]);
  const visible = useMemo(
    () =>
      data?.supported
        ? data.packages.filter(
            (p) =>
              isPackageRelevantTo(p, offered) ||
              data.requestedIds.includes(p.id) ||
              data.approvedIds.includes(p.id)
          )
        : [],
    [data, offered]
  );

  // Keep the parent's selection valid: seeded once from what was saved, then
  // trimmed to what is on offer as treatment types change.
  const seeded = useRef(false);
  useEffect(() => {
    if (!data) return;
    if (visible.length === 0) {
      if (selected !== undefined) onChange(undefined);
      return;
    }
    let base = selected ?? [];
    if (!seeded.current) {
      seeded.current = true;
      base = data.requestedIds.length > 0 ? data.requestedIds : data.approvedIds;
    }
    const visibleIds = visible.map((p) => p.id);
    let next = base.filter((id) => visibleIds.includes(id));
    if (next.length === 0) next = defaultSelection(visible);
    if (!sameIds(next, selected)) onChange(next);
  }, [data, visible, selected, onChange]);

  if (!data?.supported || data.packages.length === 0) return null;
  if (visible.length === 0) {
    return <p className="mt-3 text-[13px] font-light text-[#666]">{t("noneRelevant")}</p>;
  }

  const reachLabel = (pkg: TrackPackageOption) =>
    pkg.reach === "all"
      ? t("reachAll")
      : pkg.reach === "choice"
        ? t("reachChoice")
        : t("reachSpecialist", { names: pkg.scopeNames.join(", ") || "—" });

  const statusOf = (id: string): "approved" | "pending" | null => {
    if (data.trackApproved && data.approvedIds.includes(id)) return "approved";
    if (data.requestedIds.includes(id)) return "pending";
    return null;
  };

  return (
    <div
      role="group"
      aria-labelledby={titleId}
      aria-describedby={hintId}
      className="mt-3 flex flex-col gap-2 border-t border-border-input pt-3"
    >
      <p id={titleId} className="text-[14px] font-medium text-foreground">
        {t("pickerTitle")}
      </p>
      <p id={hintId} className="text-[13px] font-light text-[#666]">
        {t("pickerHint")}
      </p>
      <ul className="flex flex-col gap-2">
        {visible.map((pkg) => {
          const checked = selected?.includes(pkg.id) ?? false;
          // The request names at least one package, so the last one stays.
          const locked = checked && (selected?.length ?? 0) === 1;
          const status = statusOf(pkg.id);
          return (
            <li key={pkg.id}>
              {/* RTL: checkbox first = visual right; the status chip last = left. */}
              <label
                className={`flex items-start gap-3 rounded-[8px] border px-3 py-2.5 ${
                  checked ? "border-primary bg-primary/5" : "border-border-input bg-white"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={locked}
                  onChange={() =>
                    onChange(
                      checked
                        ? (selected ?? []).filter((id) => id !== pkg.id)
                        : [...(selected ?? []), pkg.id]
                    )
                  }
                  className="mt-1 size-4 shrink-0 accent-primary"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="break-words text-[14px] text-foreground">{pkg.name}</span>
                  <span className="break-words text-[12px] text-[#666]">{reachLabel(pkg)}</span>
                </span>
                {status && (
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${
                      status === "approved" ? "bg-[#e0ffed] text-[#0d8a27]" : "bg-[#FFF4D6] text-[#9A6700]"
                    }`}
                  >
                    {status === "approved" ? t("statusApproved") : t("statusPending")}
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
