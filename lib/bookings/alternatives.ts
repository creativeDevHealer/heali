import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export interface AlternativePractitioner {
  id: string;
  name: string;
  city: string;
  rating: number;
  reviews: number;
}

/**
 * Therapists who could see the patient instead — Terms §10.4 / Agreement §4.4,
 * offered when a therapist cancels a confirmed session.
 *
 * Only therapists a patient could book from discovery (approved and publicly
 * visible) who offer the same treatment type, never the one who cancelled.
 * Same city first, because a treatment is somewhere the patient has to get to;
 * then the best rated, with more reviews breaking a tie.
 */
export async function suggestAlternativePractitioners(args: {
  excludePractitionerId: string;
  domainId: string | null;
  city: string | null;
  limit?: number;
}): Promise<AlternativePractitioner[]> {
  if (!args.domainId) return [];
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("practitioner_profiles")
    .select("id, display_name, city, average_rating, total_reviews, users!inner ( full_name )")
    .eq("verification_status", "approved")
    .eq("is_publicly_visible", true)
    .contains("domain_ids", [args.domainId])
    .neq("id", args.excludePractitionerId)
    .limit(100);
  if (error) {
    console.error("[suggestAlternativePractitioners] query failed:", error);
    return [];
  }

  const city = (args.city ?? "").trim();
  return (data ?? [])
    .map((p: Record<string, unknown>) => {
      const owner = p.users as unknown as { full_name: string | null } | null;
      return {
        id: p.id as string,
        name: (p.display_name as string | null) || owner?.full_name || "",
        city: (p.city as string | null) ?? "",
        rating: Number(p.average_rating) || 0,
        reviews: Number(p.total_reviews) || 0,
      };
    })
    .filter((p) => p.name)
    .sort(
      (a, b) =>
        Number(Boolean(city) && b.city === city) - Number(Boolean(city) && a.city === city) ||
        b.rating - a.rating ||
        b.reviews - a.reviews
    )
    .slice(0, args.limit ?? 3);
}
