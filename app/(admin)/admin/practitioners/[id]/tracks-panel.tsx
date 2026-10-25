"use client";

import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { Track } from "@/lib/tracks";
import type { TrackPackageOption } from "@/lib/packages/track-packages";
import {
  approveRequestedPackages,
  fetchPractitionerTracks,
  setPractitionerTrack,
  type AdminTrackView,
} from "../actions";

type SetTrackArgs = { track: Track; approved: boolean; packageIds?: string[] };

/** Re-derive the "on the track" facts after one approval changes. */
function withApproval(state: AdminTrackView, args: SetTrackArgs): AdminTrackView {
  const { track, approved } = args;
  const packageApproved = track === "package" ? approved : state.packageApproved;
  const privateApproved = track === "private" ? approved : state.privateApproved;
  // Client notes 2026-10-25 — what the approval is for: the admin's choice,
  // else what the request names; nothing once removed.
  const approvedPackages =
    track !== "package"
      ? state.approvedPackages
      : !approved
        ? []
        : args.packageIds
          ? state.packageOptions
              .filter((p) => args.packageIds?.includes(p.id))
              .map((p) => ({ id: p.id, name: p.name }))
          : state.requestedPackages;
  return {
    ...state,
    packageApproved,
    privateApproved,
    onPackageTrack: state.packageRequested && packageApproved,
    onPrivateTrack: privateApproved,
    approvedPackages,
    approvedPackageIds: approvedPackages.map((p) => p.id),
  };
}

/**
 * Tracks — Therapist Agreement §3.1–3.2. Heali approves each therapist for the
 * packages track, the private-treatments track, or both. The packages switch
 * approves the therapist's own request; the hint says whether they made one.
 * Both switches apply at once, like the badge and protected-space switches.
 *
 * Client notes 2026-10-25 — a request names WHICH packages, and the panel
 * shows them. Approving a request approves those packages. Switching the
 * track on for someone who never asked is an invite, and it (like a request
 * that names no package) opens a package list first, so the invite says
 * which package it is for.
 */
export function TracksPanel({ practitionerId }: { practitionerId: string }) {
  const tp = useTranslations("adminPlus");
  const tTrack = useTranslations("packageTrack");
  const tc = useTranslations("common");
  const queryClient = useQueryClient();
  const queryKey = ["admin-practitioner-tracks", practitionerId];
  // The package list for an invite (or a request naming none), and its picks.
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);

  const { data: state, isLoading } = useQuery({
    queryKey,
    queryFn: () => fetchPractitionerTracks(practitionerId),
  });

  const { mutate: setTrack, isPending } = useMutation({
    mutationFn: (args: SetTrackArgs) =>
      setPractitionerTrack(practitionerId, args.track, args.approved, args.packageIds),
    onMutate: async (args) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<AdminTrackView | null>(queryKey);
      queryClient.setQueryData<AdminTrackView | null>(queryKey, (current) =>
        current ? withApproval(current, args) : current
      );
      return { previous };
    },
    onSuccess: (result, args, ctx) => {
      if (!result.success) {
        queryClient.setQueryData(queryKey, ctx?.previous);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(
        args.track === "package" && args.approved && ctx?.previous && !ctx.previous.packageRequested
          ? tTrack("adminInvitedToast")
          : tp(`tracks.${args.track}${args.approved ? "On" : "Off"}Toast`)
      );
    },
    onError: (_err, _args, ctx) => {
      queryClient.setQueryData(queryKey, ctx?.previous);
      toast.error(tc("error"));
    },
  });

  const { mutate: approveMore, isPending: isApprovingMore } = useMutation({
    mutationFn: () => approveRequestedPackages(practitionerId),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<AdminTrackView | null>(queryKey);
      queryClient.setQueryData<AdminTrackView | null>(queryKey, (current) => {
        if (!current) return current;
        const ids = new Set([...current.approvedPackageIds, ...current.requestedPackageIds]);
        const approvedPackages = current.packageOptions
          .filter((p) => ids.has(p.id))
          .map((p) => ({ id: p.id, name: p.name }));
        return { ...current, approvedPackages, approvedPackageIds: approvedPackages.map((p) => p.id) };
      });
      return { previous };
    },
    onSuccess: (result, _args, ctx) => {
      if (!result.success) {
        queryClient.setQueryData(queryKey, ctx?.previous);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(tTrack("adminAdditionalApprovedToast"));
    },
    onError: (_err, _args, ctx) => {
      queryClient.setQueryData(queryKey, ctx?.previous);
      toast.error(tc("error"));
    },
  });

  const packageHint = !state
    ? ""
    : state.packageApproved
      ? state.packageRequested
        ? tp("tracks.packageActive")
        : tp("tracks.packageApprovedNotRequested")
      : state.packageRequested
        ? tp("tracks.packageRequested")
        : tp("tracks.packageNotRequested");

  const names = (list: { name: string }[]) => list.map((p) => p.name).join(", ");
  const reachLabel = (pkg: TrackPackageOption) =>
    pkg.reach === "all"
      ? tTrack("reachAll")
      : pkg.reach === "choice"
        ? tTrack("reachChoice")
        : tTrack("reachSpecialist", { names: pkg.scopeNames.join(", ") || "—" });

  // Packages the therapist asked for after Heali approved the track.
  const additional =
    state?.packageChoiceSupported && state.packageApproved && state.approvedPackageIds.length > 0
      ? state.requestedPackages.filter((p) => !state.approvedPackageIds.includes(p.id))
      : [];

  const togglePackage = () => {
    if (!state) return;
    const turningOn = !state.packageApproved;
    // An invite, or a request naming no package: choose the packages first.
    // With no catalogue (or before the migration) it applies at once, as before.
    if (
      turningOn &&
      state.packageChoiceSupported &&
      state.packageOptions.length > 0 &&
      state.requestedPackages.length === 0
    ) {
      setChosen(state.packageOptions.filter((p) => p.reach === "all").map((p) => p.id));
      setChoosing(true);
      return;
    }
    setChoosing(false);
    setTrack({ track: "package", approved: turningOn });
  };

  const packageExtra: ReactNode =
    state?.packageChoiceSupported ? (
      <>
        {(state.packageRequested || state.approvedPackages.length > 0) && (
          <dl className="flex flex-col gap-1 text-[13px]">
            {state.packageRequested && (
              <div className="flex flex-wrap gap-x-1">
                <dt className="text-muted-foreground">{tTrack("adminRequestedLabel")}</dt>
                <dd className="min-w-0 break-words font-medium text-black">
                  {state.requestedPackages.length > 0
                    ? names(state.requestedPackages)
                    : tTrack("adminNoneNamed")}
                </dd>
              </div>
            )}
            {state.packageApproved && state.approvedPackages.length > 0 && (
              <div className="flex flex-wrap gap-x-1">
                <dt className="text-muted-foreground">{tTrack("adminApprovedLabel")}</dt>
                <dd className="min-w-0 break-words font-medium text-black">{names(state.approvedPackages)}</dd>
              </div>
            )}
          </dl>
        )}

        {additional.length > 0 && (
          <div className="flex flex-col items-start gap-2 rounded-[8px] border border-[#f2dda0] bg-white p-3">
            <p className="break-words text-[13px] text-black">
              {tTrack("adminAdditional", { packages: names(additional) })}
            </p>
            <Button size="sm" disabled={isApprovingMore} onClick={() => approveMore()}>
              {tTrack("adminApproveAdditional")}
            </Button>
          </div>
        )}

        {choosing && !state.packageApproved && (
          <div className="flex flex-col gap-2 rounded-[8px] border border-border-input bg-white p-3">
            <p className="text-[14px] font-medium text-black">
              {state.packageRequested ? tTrack("adminChooseForRequestTitle") : tTrack("adminInviteTitle")}
            </p>
            <p className="text-[12px] text-muted-foreground">
              {state.packageRequested ? tTrack("adminChooseForRequestHint") : tTrack("adminInviteHint")}
            </p>
            <ul className="flex max-h-[240px] flex-col gap-2 overflow-y-auto">
              {state.packageOptions.map((pkg) => (
                <li key={pkg.id}>
                  {/* RTL: checkbox first = visual right. */}
                  <label className="flex items-start gap-2 text-[14px]">
                    <input
                      type="checkbox"
                      className="mt-1 size-4 shrink-0 accent-primary"
                      checked={chosen.includes(pkg.id)}
                      onChange={() =>
                        setChosen((prev) =>
                          prev.includes(pkg.id) ? prev.filter((id) => id !== pkg.id) : [...prev, pkg.id]
                        )
                      }
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="break-words text-black">{pkg.name}</span>
                      <span className="break-words text-[12px] text-muted-foreground">
                        {reachLabel(pkg)}
                        {!pkg.relevant && ` · ${tTrack("adminNotRelevant")}`}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={chosen.length === 0 || isPending}
                onClick={() => {
                  setChoosing(false);
                  setTrack({ track: "package", approved: true, packageIds: chosen });
                }}
              >
                {state.packageRequested ? tTrack("adminApproveConfirm") : tTrack("adminInviteConfirm")}
              </Button>
              <Button size="sm" variant="secondary" className="bg-[#f4f7f7]" onClick={() => setChoosing(false)}>
                {tc("cancel")}
              </Button>
            </div>
          </div>
        )}
      </>
    ) : null;

  const rows: {
    track: Track;
    label: string;
    hint: string;
    checked: boolean;
    highlight: boolean;
    onToggle: () => void;
    extra?: ReactNode;
  }[] = state
    ? [
        {
          track: "package",
          label: tp("tracks.packageLabel"),
          hint: packageHint,
          checked: state.packageApproved,
          // A request waiting on Heali is what this panel exists to surface.
          highlight: (state.packageRequested && !state.packageApproved) || additional.length > 0,
          onToggle: togglePackage,
          extra: packageExtra,
        },
        {
          track: "private",
          label: tp("tracks.privateLabel"),
          hint: state.privateApproved ? tp("tracks.privateActive") : tp("tracks.privateOff"),
          checked: state.privateApproved,
          highlight: false,
          onToggle: () => setTrack({ track: "private", approved: !state.privateApproved }),
        },
      ]
    : [];

  return (
    <div className="rounded-[12px] border border-border bg-white p-4 sm:p-6">
      <h2 className="mb-1 text-[18px] font-semibold text-black">{tp("tracks.title")}</h2>
      <p className="mb-4 text-[13px] text-muted-foreground">{tp("tracks.hint")}</p>
      {isLoading ? (
        <div className="flex justify-center py-4"><Spinner /></div>
      ) : !state ? (
        <p className="text-[14px] text-muted-foreground">{tc("error")}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((row) => (
            <div
              key={row.track}
              className={`flex flex-col gap-3 rounded-[10px] border px-4 py-3 ${
                row.highlight ? "border-[#f2dda0] bg-[#fffbeb]" : "border-border-input bg-[#f9f9f9]"
              }`}
            >
              {/* RTL: the text first = visual right, the switch last = left. */}
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[14px] font-medium text-black">{row.label}</p>
                  <p className="text-[13px] text-muted-foreground">{row.hint}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={row.checked}
                  aria-label={row.label}
                  disabled={isPending}
                  onClick={row.onToggle}
                  className={`relative h-[28px] w-[52px] shrink-0 rounded-full transition-colors disabled:opacity-60 ${
                    row.checked ? "bg-primary" : "bg-border-input"
                  }`}
                >
                  <span
                    className={`absolute top-[3px] size-[22px] rounded-full bg-white transition-all ${
                      row.checked ? "start-[27px]" : "start-[3px]"
                    }`}
                  />
                </button>
              </div>
              {row.extra}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
