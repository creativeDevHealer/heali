import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { DashboardBooking } from "./kpi-actions";

/**
 * Every query the therapist's booking screens hold — the dashboard summary,
 * each KPI list page, and My Patients — lives under this prefix, so one
 * booking changed optimistically is changed wherever it is on screen, and the
 * refetch that confirms it stays within these queries.
 */
export const DASHBOARD_QUERY_KEY = ["practitioner-dashboard"] as const;

/** Which of the always-shown lists a change takes the booking out of. */
export interface LeavesLists {
  /** Approved or declined: no longer waiting for an answer. */
  pendingApprovals?: boolean;
  /** Reported or cancelled: no longer waiting for a report. */
  awaitingReport?: boolean;
}

export type DashboardSnapshot = [QueryKey, unknown][];

function patchData(
  data: unknown,
  bookingId: string,
  patch: Partial<DashboardBooking>,
  leaves: LeavesLists
): unknown {
  if (!data || typeof data !== "object") return data;
  const shaped = data as {
    rows?: DashboardBooking[];
    pendingApprovals?: DashboardBooking[];
    awaitingReport?: DashboardBooking[];
  };
  const apply = (list: DashboardBooking[]) =>
    list.map((b) => (b.id === bookingId ? { ...b, ...patch } : b));
  const drop = (list: DashboardBooking[]) => list.filter((b) => b.id !== bookingId);
  return {
    ...shaped,
    ...(shaped.rows ? { rows: apply(shaped.rows) } : {}),
    ...(shaped.pendingApprovals
      ? {
          pendingApprovals: leaves.pendingApprovals
            ? drop(shaped.pendingApprovals)
            : apply(shaped.pendingApprovals),
        }
      : {}),
    ...(shaped.awaitingReport
      ? {
          awaitingReport: leaves.awaitingReport
            ? drop(shaped.awaitingReport)
            : apply(shaped.awaitingReport),
        }
      : {}),
  };
}

/**
 * The optimistic half of a booking mutation: patch the booking in every cached
 * list at once, and return what was there so an error can put it back.
 */
export async function patchBookingEverywhere(
  queryClient: QueryClient,
  bookingId: string,
  patch: Partial<DashboardBooking>,
  leaves: LeavesLists = {}
): Promise<DashboardSnapshot> {
  await queryClient.cancelQueries({ queryKey: DASHBOARD_QUERY_KEY });
  const snapshot = queryClient.getQueriesData({ queryKey: DASHBOARD_QUERY_KEY });
  queryClient.setQueriesData({ queryKey: DASHBOARD_QUERY_KEY }, (data: unknown) =>
    patchData(data, bookingId, patch, leaves)
  );
  return snapshot;
}

export function restoreSnapshot(queryClient: QueryClient, snapshot?: DashboardSnapshot) {
  for (const [key, data] of snapshot ?? []) queryClient.setQueryData(key, data);
}
