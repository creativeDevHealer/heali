import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { parseScope } from "@/app/(public)/packages/constants";

/**
 * What a purchase, a gift or a conversion can be redeemed for.
 *
 * Moved here from the packages actions so a conversion in the wallet snapshots
 * a package's limits exactly the way checkout does.
 */

export type ScopeSnapshot = { domain_ids: string[]; specialty_ids?: string[] };

/**
 * The package's specialty limit, copied onto a purchase or gift — admin
 * requirements 2026-09. Only included when the catalogue row carries the
 * column, so a write can't fail on a database the migration hasn't reached.
 */
function specialtySnapshot(pkg: Record<string, unknown>): { specialty_ids?: string[] } {
  return Array.isArray(pkg.specialty_ids) ? { specialty_ids: pkg.specialty_ids as string[] } : {};
}

/**
 * A regular package copies its own limits. A "customer chooses" package
 * (client, 2026-09-14 — the Starter package) takes the field picked at
 * checkout, checked here against the live taxonomy so a forged value can't name
 * something that doesn't exist.
 */
export async function scopeSnapshot(
  pkg: Record<string, unknown>,
  choice: string | undefined
): Promise<ScopeSnapshot | "required" | "invalid"> {
  if (!pkg.buyer_chooses_scope) {
    return { domain_ids: (pkg.domain_ids as string[]) ?? [], ...specialtySnapshot(pkg) };
  }
  if (!choice) return "required";
  const parsed = parseScope(choice);
  if (!parsed) return "invalid";
  // Heali All — open to every therapist, like the catalogue's own Heali All.
  if (parsed.kind === "all") return { domain_ids: [], specialty_ids: [] };

  const admin = createAdminClient();
  if (parsed.kind === "domain") {
    const { data } = await admin
      .from("treatment_domains")
      .select("id")
      .eq("id", parsed.id)
      .eq("is_active", true)
      .maybeSingle();
    return data ? { domain_ids: [parsed.id], specialty_ids: [] } : "invalid";
  }
  const { data } = await admin
    .from("specialties")
    .select("id, domain_id")
    .eq("id", parsed.id)
    .eq("is_active", true)
    .maybeSingle();
  return data
    ? { domain_ids: data.domain_id ? [data.domain_id as string] : [], specialty_ids: [parsed.id] }
    : "invalid";
}
