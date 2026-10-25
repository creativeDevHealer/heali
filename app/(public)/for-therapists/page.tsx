import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { BECOME_PRACTITIONER_PATH } from "@/lib/auth/practitioner-capability";
import { ForTherapistsGate } from "./for-therapists-gate";

/**
 * Therapist entry gate — patient notes #69 (and therapist notes #3); the gate
 * itself is ForTherapistsGate.
 *
 * Client notes 2026-10-25 — "join" and "log in" mean nothing to someone already
 * signed in as a patient (the footer link brings them here too), so they go
 * straight on to join with the account they have. /become-practitioner sends
 * one who already joined on to their therapist area. Everyone else — guests,
 * therapists, admins — sees the gate as before.
 */
export default async function ForTherapistsPage() {
  let isPatient = false;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const { data: account } = await supabase.from("users").select("role").eq("id", user.id).maybeSingle();
      isPatient = account?.role === "patient";
    }
  } catch {
    // Never block the gate on an auth hiccup — it works for guests anyway.
  }
  // Outside the try: redirect() works by throwing.
  if (isPatient) redirect(BECOME_PRACTITIONER_PATH);

  return <ForTherapistsGate />;
}
