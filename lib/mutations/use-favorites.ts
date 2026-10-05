"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useUser } from "@/lib/user-context";
import type { PractitionerCardData } from "@/components/shared/practitioner-card";
import { fetchFavoriteIds, setFavorite } from "./favorites";

/** The favorites page list (full cards). */
export const FAVORITES_KEY = ["favorites"] as const;
/** Just the saved ids, per account — what every heart on the site reads. */
const favoriteIdsKey = (userId: string) => ["favorite-ids", userId] as const;

/** A refusal the server explained (already translated) — shown as-is. */
class FavoriteActionError extends Error {
  constructor(
    message: string | undefined,
    readonly code?: "unauthenticated" | "not_patient"
  ) {
    super(message);
  }
}

/** Where the heart sends a signed-out visitor: log in, then back to this page. */
function loginHereHref(): string {
  const here = `${window.location.pathname}${window.location.search}`;
  return `/login?next=${encodeURIComponent(here)}`;
}

/**
 * Favorites everywhere a therapist appears — PRD §8.2.
 *
 * One cache entry of ids drives every heart (discovery, home, profile, the
 * assistant's results), so saving on one card lights the same therapist up
 * everywhere else without a re-fetch. The write is optimistic: the heart
 * flips at once, the favorites list drops an unsaved card at once, and a
 * failed write puts both back and says so.
 *
 * A signed-out visitor is sent to log in and brought back to the page they
 * were on. Only patients have favorites; other accounts get a short notice.
 */
export function useFavorites() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const t = useTranslations("discoveryPlus");
  const tFavorites = useTranslations("patient.favorites");
  const { authUser, role, isLoading: isUserLoading } = useUser();
  const userId = authUser?.id ?? "";
  const isPatient = role === "patient";

  const { data: ids } = useQuery({
    queryKey: favoriteIdsKey(userId),
    queryFn: () => fetchFavoriteIds(),
    enabled: isPatient && Boolean(userId),
  });

  const { mutate } = useMutation({
    mutationFn: async ({
      practitionerId,
      favorite,
    }: {
      practitionerId: string;
      favorite: boolean;
      /** The account whose cache the optimistic update went into. */
      ownerId: string;
    }) => {
      const result = await setFavorite(practitionerId, favorite);
      if (!result.success) throw new FavoriteActionError(result.error, result.code);
      return result;
    },
    onMutate: async ({ practitionerId, favorite, ownerId }) => {
      const idsKey = favoriteIdsKey(ownerId);
      await Promise.all([
        queryClient.cancelQueries({ queryKey: idsKey }),
        queryClient.cancelQueries({ queryKey: FAVORITES_KEY }),
      ]);

      queryClient.setQueryData<string[]>(idsKey, (old = []) =>
        favorite ? [...new Set([...old, practitionerId])] : old.filter((id) => id !== practitionerId)
      );

      // An unsaved card leaves the favorites list straight away. A newly saved
      // one is added when that list is next read (onSettled below) — the card
      // the patient tapped may not carry everything the list shows.
      const list = queryClient.getQueryData<PractitionerCardData[]>(FAVORITES_KEY);
      const removed = favorite ? undefined : list?.find((p) => p.id === practitionerId);
      if (removed) {
        queryClient.setQueryData<PractitionerCardData[]>(FAVORITES_KEY, (old) =>
          old?.filter((p) => p.id !== practitionerId)
        );
      }
      return { removedIndex: removed ? list!.indexOf(removed) : -1, removed };
    },
    onError: (err, { practitionerId, favorite, ownerId }, context) => {
      // Undo only this one change, so another heart tapped meanwhile keeps
      // its own optimistic state.
      queryClient.setQueryData<string[]>(favoriteIdsKey(ownerId), (old = []) =>
        favorite ? old.filter((id) => id !== practitionerId) : [...new Set([...old, practitionerId])]
      );
      if (context?.removed) {
        const card = context.removed;
        queryClient.setQueryData<PractitionerCardData[]>(FAVORITES_KEY, (old) => {
          if (!old || old.some((p) => p.id === card.id)) return old;
          const next = [...old];
          next.splice(Math.min(context.removedIndex, next.length), 0, card);
          return next;
        });
      }
      // The session had expired, or the tap came before it was read.
      if (err instanceof FavoriteActionError && err.code === "unauthenticated") {
        router.push(loginHereHref());
        return;
      }
      if (err instanceof FavoriteActionError && err.code === "not_patient") {
        toast.info(err.message || t("favoritesPatientsOnly"));
        return;
      }
      toast.error(
        err instanceof FavoriteActionError && err.message ? err.message : tFavorites("updateError")
      );
    },
    onSettled: (_data, error, { favorite }) => {
      // Surgical: only the full list, and only after a save — an unsave is
      // already reflected exactly.
      if (!error && favorite) queryClient.invalidateQueries({ queryKey: FAVORITES_KEY });
    },
  });

  const isFavorite = useCallback(
    (practitionerId: string, fallback = false) => (ids ? ids.includes(practitionerId) : fallback),
    [ids]
  );

  const toggle = useCallback(
    (practitionerId: string, currentlyFavorite: boolean) => {
      // While the session is still being read the tap goes straight to the
      // server, which knows who is asking — it used to be dropped silently
      // (client notes 2026-10-04 §5); a refusal comes back as a toast or a
      // redirect to log in.
      if (!isUserLoading && !authUser) {
        router.push(loginHereHref());
        return;
      }
      if (role && !isPatient) {
        toast.info(t("favoritesPatientsOnly"));
        return;
      }
      mutate({ practitionerId, favorite: !currentlyFavorite, ownerId: userId });
    },
    [authUser, isPatient, isUserLoading, mutate, role, router, t, userId]
  );

  return { isFavorite, toggle };
}
