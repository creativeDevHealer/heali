"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import type { Track, TrackState } from "@/lib/tracks";
import { fetchPractitionerTracks, setPractitionerTrack } from "../actions";

/** Re-derive the "on the track" facts after one approval changes. */
function withApproval(state: TrackState, track: Track, approved: boolean): TrackState {
  const packageApproved = track === "package" ? approved : state.packageApproved;
  const privateApproved = track === "private" ? approved : state.privateApproved;
  return {
    ...state,
    packageApproved,
    privateApproved,
    onPackageTrack: state.packageRequested && packageApproved,
    onPrivateTrack: privateApproved,
  };
}

/**
 * Tracks — Therapist Agreement §3.1–3.2. Heali approves each therapist for the
 * packages track, the private-treatments track, or both. The packages switch
 * approves the therapist's own request; the hint says whether they made one.
 * Both switches apply at once, like the badge and protected-space switches.
 */
export function TracksPanel({ practitionerId }: { practitionerId: string }) {
  const tp = useTranslations("adminPlus");
  const tc = useTranslations("common");
  const queryClient = useQueryClient();
  const queryKey = ["admin-practitioner-tracks", practitionerId];

  const { data: state, isLoading } = useQuery({
    queryKey,
    queryFn: () => fetchPractitionerTracks(practitionerId),
  });

  const { mutate: setTrack, isPending } = useMutation({
    mutationFn: (args: { track: Track; approved: boolean }) =>
      setPractitionerTrack(practitionerId, args.track, args.approved),
    onMutate: async (args) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<TrackState | null>(queryKey);
      queryClient.setQueryData<TrackState | null>(queryKey, (current) =>
        current ? withApproval(current, args.track, args.approved) : current
      );
      return { previous };
    },
    onSuccess: (result, args, ctx) => {
      if (!result.success) {
        queryClient.setQueryData(queryKey, ctx?.previous);
        toast.error(result.error ?? tc("error"));
        return;
      }
      toast.success(tp(`tracks.${args.track}${args.approved ? "On" : "Off"}Toast`));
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

  const rows: { track: Track; label: string; hint: string; checked: boolean; highlight: boolean }[] = state
    ? [
        {
          track: "package",
          label: tp("tracks.packageLabel"),
          hint: packageHint,
          checked: state.packageApproved,
          // A request waiting on Heali is what this panel exists to surface.
          highlight: state.packageRequested && !state.packageApproved,
        },
        {
          track: "private",
          label: tp("tracks.privateLabel"),
          hint: state.privateApproved ? tp("tracks.privateActive") : tp("tracks.privateOff"),
          checked: state.privateApproved,
          highlight: false,
        },
      ]
    : [];

  return (
    <div className="rounded-[12px] border border-border bg-white p-6">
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
              className={`flex items-center justify-between gap-3 rounded-[10px] border px-4 py-3 ${
                row.highlight ? "border-[#f2dda0] bg-[#fffbeb]" : "border-border-input bg-[#f9f9f9]"
              }`}
            >
              <div>
                <p className="text-[14px] font-medium text-black">{row.label}</p>
                <p className="text-[13px] text-muted-foreground">{row.hint}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={row.checked}
                aria-label={row.label}
                disabled={isPending}
                onClick={() => setTrack({ track: row.track, approved: !row.checked })}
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
          ))}
        </div>
      )}
    </div>
  );
}
