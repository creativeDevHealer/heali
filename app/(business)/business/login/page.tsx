import { redirect } from "next/navigation";

/**
 * Org login — B2B note #14.
 *
 * Organisations authenticate with the same Supabase account system as everyone
 * else; what makes someone an org user is a row in `org_members`, not a
 * separate credential store. So this reuses /login rather than duplicating an
 * auth screen, and `next` carries them on afterwards — to employee management,
 * the organisation's main page (client notes, 2026-09-17).
 */
export default function BusinessLoginPage() {
  redirect("/login?next=/business/dashboard/employees");
}
