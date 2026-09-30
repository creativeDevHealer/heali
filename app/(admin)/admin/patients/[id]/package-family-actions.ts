"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth/require-admin";

/**
 * Family members on a patient's packages — Terms §8.5, Privacy §2.2 ("family
 * members authorised" is data Heali holds), for the admin patient page.
 *
 * Both directions: who this patient authorised on their own packages (revoked
 * ones included, for the record), and whose packages this patient may use.
 */

export interface AdminFamilyMember {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface AdminPatientPackageFamily {
  asHolder: {
    packageId: string;
    packageName: string;
    members: AdminFamilyMember[];
  }[];
  asMember: {
    packageId: string;
    packageName: string;
    holderId: string;
    holderName: string;
  }[];
}

export async function fetchPatientPackageFamily(patientId: string): Promise<AdminPatientPackageFamily> {
  await requireAdmin();
  const admin = createAdminClient();
  const empty: AdminPatientPackageFamily = { asHolder: [], asMember: [] };

  const { data: patient } = await admin.from("users").select("email").eq("id", patientId).maybeSingle();
  const email = ((patient?.email as string | undefined) ?? "").trim().toLowerCase();

  // Tolerates a database the 2026-10 migration hasn't reached: the table is
  // missing, the read errors, and there is nothing to show.
  const [{ data: authorised, error }, { data: memberships }] = await Promise.all([
    admin
      .from("package_family_members")
      .select("*")
      .eq("holder_id", patientId)
      .order("created_at", { ascending: true }),
    email
      ? admin
          .from("package_family_members")
          .select("*")
          .eq("member_email", email)
          .is("revoked_at", null)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  if (error) return empty;

  const packageIds = [
    ...new Set(
      [...(authorised ?? []), ...(memberships ?? [])].map((m) => m.patient_package_id as string)
    ),
  ];
  const holderIds = [...new Set((memberships ?? []).map((m) => m.holder_id as string))];
  const [{ data: packages }, { data: holders }] = await Promise.all([
    packageIds.length
      ? admin.from("patient_packages").select("id, package_name").in("id", packageIds)
      : Promise.resolve({ data: [] as { id: string; package_name: string }[] }),
    holderIds.length
      ? admin.from("users").select("id, full_name").in("id", holderIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string }[] }),
  ]);
  const packageName = new Map((packages ?? []).map((p) => [p.id as string, (p.package_name as string) ?? ""]));
  const holderName = new Map((holders ?? []).map((h) => [h.id as string, (h.full_name as string) ?? ""]));

  const byPackage = new Map<string, AdminPatientPackageFamily["asHolder"][number]>();
  for (const m of authorised ?? []) {
    const id = m.patient_package_id as string;
    const entry = byPackage.get(id) ?? { packageId: id, packageName: packageName.get(id) ?? "", members: [] };
    entry.members.push({
      id: m.id as string,
      name: (m.member_name as string) ?? "",
      email: (m.member_email as string) ?? "",
      createdAt: m.created_at as string,
      revokedAt: (m.revoked_at as string | null) ?? null,
    });
    byPackage.set(id, entry);
  }

  return {
    asHolder: [...byPackage.values()],
    asMember: (memberships ?? [])
      .filter((m) => m.holder_id !== patientId)
      .map((m) => ({
        packageId: m.patient_package_id as string,
        packageName: packageName.get(m.patient_package_id as string) ?? "",
        holderId: m.holder_id as string,
        holderName: holderName.get(m.holder_id as string) ?? "",
      })),
  };
}
