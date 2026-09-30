"use client";

import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchMyMatches, rememberMatches } from "@/app/(public)/questionnaire/match-actions";
import type { PractitionerCardData } from "@/components/shared/practitioner-card";

/** The patient's saved assistant matches — the Matched tab and the home page. */
export const PATIENT_MATCHES_KEY = ["patient-matches"] as const;

export function usePatientMatches({
  enabled = true,
  initialData,
}: { enabled?: boolean; initialData?: PractitionerCardData[] } = {}) {
  return useQuery({
    queryKey: PATIENT_MATCHES_KEY,
    queryFn: () => fetchMyMatches(),
    enabled,
    initialData,
  });
}

/**
 * A guest's finished assistant, waiting for them to sign up — PRD §9.1.
 *
 * The assistant is open to guests, and there is no account to save their
 * match to yet. The keywords wait in this tab's session storage; the first
 * patient page they reach after signing up claims them (useClaimPendingMatches).
 * Session storage and a short expiry, so a match left on a shared computer
 * doesn't land in the next person's account.
 */
const PENDING_KEY = "heali.pendingMatches";
const PENDING_TTL_MS = 2 * 60 * 60 * 1000;

export function stashPendingMatches(keywords: string[]) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ keywords, at: Date.now() }));
  } catch {
    // Storage blocked (private mode, disabled cookies): the match just isn't
    // carried over, which is what happened before.
  }
}

/** Reads and clears the stash, so it is claimed at most once. */
function takePendingMatches(): string[] | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_KEY);
    const parsed = JSON.parse(raw) as { keywords?: unknown; at?: unknown };
    if (!Array.isArray(parsed.keywords) || typeof parsed.at !== "number") return null;
    if (Date.now() - parsed.at > PENDING_TTL_MS) return null;
    return parsed.keywords.filter((k): k is string => typeof k === "string");
  } catch {
    return null;
  }
}

/**
 * Saves a guest's pending match to the account they just signed in to, and
 * puts the result straight into the matches cache — the section showing it
 * updates without a re-fetch. Mounted on patient-only pages.
 */
export function useClaimPendingMatches() {
  const queryClient = useQueryClient();
  const claimed = useRef(false);

  useEffect(() => {
    if (claimed.current) return;
    claimed.current = true;
    const keywords = takePendingMatches();
    if (!keywords) return;
    rememberMatches(keywords)
      .then((result) => {
        if (result.saved) queryClient.setQueryData(PATIENT_MATCHES_KEY, result.matches);
      })
      .catch((err) => console.error("[matches] claiming the guest's match failed:", err));
  }, [queryClient]);
}
