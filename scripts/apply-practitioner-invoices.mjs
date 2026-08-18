/**
 * Adds `practitioner_invoices` — the billing record behind My Income
 * (therapist notes T57–T72).
 *
 * One row per practitioner per billing month. The row is created when the
 * therapist opens the period or when the monthly job sweeps, and carries the
 * session count and amount as a snapshot: prices can change later, but what
 * was invoiced must not.
 *
 * Status mirrors T65 exactly — draft → pending_approval → approved — with
 * approval by the Heali admin being the final state.
 */
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

const statements = [
  `CREATE TABLE IF NOT EXISTS practitioner_invoices (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     practitioner_id uuid NOT NULL REFERENCES practitioner_profiles(id) ON DELETE CASCADE,
     period_start date NOT NULL,
     period_end date NOT NULL,
     sessions integer NOT NULL DEFAULT 0,
     amount numeric(10,2) NOT NULL DEFAULT 0,
     status text NOT NULL DEFAULT 'draft',
     submitted_at timestamptz,
     approved_at timestamptz,
     approved_by_admin_id uuid REFERENCES users(id) ON DELETE SET NULL,
     paid_at timestamptz,
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT practitioner_invoice_status CHECK (status IN ('draft','pending_approval','approved')),
     CONSTRAINT practitioner_invoice_period CHECK (period_end >= period_start)
   )`,
  // One invoice per practitioner per period — the uniqueness is what makes
  // "open or create this month's invoice" safe to call repeatedly.
  `CREATE UNIQUE INDEX IF NOT EXISTS practitioner_invoices_period
     ON practitioner_invoices (practitioner_id, period_start)`,
  `ALTER TABLE practitioner_invoices ENABLE ROW LEVEL SECURITY`,

  `DROP POLICY IF EXISTS pi_select_own ON practitioner_invoices`,
  `CREATE POLICY pi_select_own ON practitioner_invoices
     FOR SELECT TO authenticated
     USING (
       public.is_admin()
       OR EXISTS (
         SELECT 1 FROM practitioner_profiles p
         WHERE p.id = practitioner_invoices.practitioner_id AND p.user_id = auth.uid()
       )
     )`,
  // Writes go through server actions on the service role; no client-side
  // insert or update path exists, so no INSERT/UPDATE policy is granted.
  `DROP POLICY IF EXISTS pi_admin_all ON practitioner_invoices`,
  `CREATE POLICY pi_admin_all ON practitioner_invoices
     FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())`,
];

try {
  await sql.begin(async (tx) => {
    for (const statement of statements) {
      await tx.unsafe(statement);
      console.log("ok:", statement.split("\n")[0].slice(0, 70));
    }
  });
  console.log("\npractitioner_invoices ready.");
} catch (err) {
  console.error("failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
