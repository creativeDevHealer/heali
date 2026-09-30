import "server-only";

import type { User } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Family members on a package — Terms of Use §8.5 ("a package can be used by
 * the buyer and their family members"), Privacy Policy §2.2 and §17.
 *
 * The holder authorises someone by name and email. Whoever is signed in with
 * that address — an account that existed already or one made for the purpose —
 * sees the package in their wallet and can book with it. The session comes out
 * of the holder's package; the booking itself stays in the member's name.
 *
 * Matching is on the address the account signed in with, and only once that
 * address is confirmed: an unconfirmed sign-up with someone else's address
 * must not be enough to spend their family's sessions.
 */

type AuthUser = Pick<User, "id" | "email" | "email_confirmed_at">;

/** The account's address, lowercased, when it is confirmed enough to match a share on. */
export function confirmedEmailOf(user: AuthUser): string | null {
  if (!user.email || !user.email_confirmed_at) return null;
  return user.email.trim().toLowerCase();
}

export interface SharedPackage {
  membershipId: string;
  holderId: string;
  holderName: string;
  /** The holder's patient_packages row, as stored (`*`). */
  pkg: Record<string, unknown>;
}

/**
 * Packages other people have shared with this account: active shares on
 * packages that haven't been cancelled. Balance is left to the caller — the
 * wallet shows an empty shared package, the booking flow doesn't offer one.
 *
 * Tolerates a database the 2026-10 migration hasn't reached: the table is
 * missing, the read errors, and nothing is shared.
 */
export async function fetchSharedPackages(user: AuthUser): Promise<SharedPackage[]> {
  const email = confirmedEmailOf(user);
  if (!email) return [];

  const admin = createAdminClient();
  const { data: shares, error } = await admin
    .from("package_family_members")
    .select("id, patient_package_id, holder_id")
    .eq("member_email", email)
    .is("revoked_at", null);
  if (error || !shares) return [];

  // Someone can't be a family member on their own package.
  const others = shares.filter((s) => s.holder_id !== user.id);
  if (others.length === 0) return [];

  const [{ data: packages }, { data: holders }] = await Promise.all([
    admin
      .from("patient_packages")
      .select("*")
      .in(
        "id",
        others.map((s) => s.patient_package_id as string)
      ),
    admin
      .from("users")
      .select("id, full_name")
      .in("id", [...new Set(others.map((s) => s.holder_id as string))]),
  ]);

  const packageById = new Map((packages ?? []).map((p) => [p.id as string, p as Record<string, unknown>]));
  const holderName = new Map((holders ?? []).map((h) => [h.id as string, (h.full_name as string) ?? ""]));

  return others.flatMap((s) => {
    const pkg = packageById.get(s.patient_package_id as string);
    if (!pkg || pkg.canceled_at) return [];
    return [
      {
        membershipId: s.id as string,
        holderId: s.holder_id as string,
        holderName: holderName.get(s.holder_id as string) ?? "",
        pkg,
      },
    ];
  });
}

/** Whether this account may book with the package as an authorised family member. */
export async function isAuthorisedFamilyMember(
  patientPackageId: string,
  user: AuthUser
): Promise<boolean> {
  const email = confirmedEmailOf(user);
  if (!email) return false;
  const { data, error } = await createAdminClient()
    .from("package_family_members")
    .select("id, holder_id")
    .eq("patient_package_id", patientPackageId)
    .eq("member_email", email)
    .is("revoked_at", null)
    .limit(1);
  if (error || !data || data.length === 0) return false;
  return data[0].holder_id !== user.id;
}
