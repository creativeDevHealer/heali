import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Approved patient testimonials for the homepage — client notes 2026-09-28 §3.
 *
 * Collected at the end of the post-treatment survey and published only after an
 * admin approves them (/admin/reviews → Testimonials). The table is
 * service-role only, so this reads through the admin client and exposes
 * nothing but what the section shows: the chosen display name and the text.
 *
 * An empty list when the table is missing (migration not run yet) or anything
 * fails — the homepage must render regardless.
 */

export interface PublishedTestimonial {
  id: string;
  displayName: string;
  body: string;
  /** The language it was written in, so it can be laid out in its own direction. */
  locale: string;
}

export async function fetchPublishedTestimonials(limit = 6): Promise<PublishedTestimonial[]> {
  try {
    const { data, error } = await createAdminClient()
      .from("site_testimonials")
      .select("id, display_name, body, locale")
      .eq("status", "approved")
      .eq("consent_to_publish", true)
      .order("reviewed_at", { ascending: false, nullsFirst: false })
      .limit(limit);
    if (error) {
      console.error("[testimonials] read failed:", error.message);
      return [];
    }
    return (data ?? []).map((row: { id: string; display_name: string; body: string; locale: string }) => ({
      id: row.id,
      displayName: row.display_name,
      body: row.body,
      locale: row.locale,
    }));
  } catch (err) {
    console.error("[testimonials] read threw:", err);
    return [];
  }
}
