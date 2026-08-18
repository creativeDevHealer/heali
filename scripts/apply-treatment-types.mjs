// Therapist notes #12–#23 — per-treatment-type pricing.
//
// Creates the tables, RLS, the min-price sync trigger, and migrates every
// existing practitioner's single price into one approved block so nobody stops
// trading during the switch. Idempotent — safe to re-run.
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

await sql.begin(async (tx) => {
  await tx.unsafe(`
    CREATE TABLE IF NOT EXISTS platform_settings (
      key text PRIMARY KEY,
      value jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await tx.unsafe(`
    INSERT INTO platform_settings (key, value) VALUES
      ('package_session_payout', '150'),
      ('percentage_therapist_share', '70')
    ON CONFLICT (key) DO NOTHING
  `);

  await tx.unsafe(`
    CREATE TABLE IF NOT EXISTS practitioner_treatment_types (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      practitioner_id uuid NOT NULL REFERENCES practitioner_profiles(id) ON DELETE CASCADE,
      domain_id uuid REFERENCES treatment_domains(id) ON DELETE SET NULL,
      custom_domain_name text,
      specialty_ids uuid[] NOT NULL DEFAULT '{}',
      custom_specialty_names text[] NOT NULL DEFAULT '{}',
      price numeric(10,2) NOT NULL DEFAULT 0,
      certificate_url text,
      invoice_urls text[] NOT NULL DEFAULT '{}',
      status text NOT NULL DEFAULT 'pending',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT treatment_type_named CHECK (domain_id IS NOT NULL OR custom_domain_name IS NOT NULL)
    )
  `);
  await tx.unsafe(
    `CREATE INDEX IF NOT EXISTS ptt_practitioner_idx ON practitioner_treatment_types (practitioner_id)`
  );
  await tx.unsafe(
    `ALTER TABLE practitioner_profiles ADD COLUMN IF NOT EXISTS package_model_enabled boolean NOT NULL DEFAULT false`
  );

  // ── RLS ────────────────────────────────────────────────────────────
  for (const stmt of [
    `ALTER TABLE practitioner_treatment_types ENABLE ROW LEVEL SECURITY`,
    `DROP POLICY IF EXISTS ptt_select_public ON practitioner_treatment_types`,
    `CREATE POLICY ptt_select_public ON practitioner_treatment_types FOR SELECT
       USING (status = 'approved' AND practitioner_id IN (
         SELECT id FROM practitioner_profiles
         WHERE is_publicly_visible = true AND verification_status = 'approved'))`,
    `DROP POLICY IF EXISTS ptt_select_own ON practitioner_treatment_types`,
    `CREATE POLICY ptt_select_own ON practitioner_treatment_types FOR SELECT
       USING (practitioner_id IN (SELECT id FROM practitioner_profiles WHERE user_id = auth.uid()))`,
    `DROP POLICY IF EXISTS ptt_write_own ON practitioner_treatment_types`,
    `CREATE POLICY ptt_write_own ON practitioner_treatment_types FOR ALL
       USING (practitioner_id IN (SELECT id FROM practitioner_profiles WHERE user_id = auth.uid()))
       WITH CHECK (practitioner_id IN (SELECT id FROM practitioner_profiles WHERE user_id = auth.uid()))`,
    `DROP POLICY IF EXISTS ptt_admin_all ON practitioner_treatment_types`,
    `CREATE POLICY ptt_admin_all ON practitioner_treatment_types FOR ALL USING (is_admin())`,

    `ALTER TABLE platform_settings ENABLE ROW LEVEL SECURITY`,
    `DROP POLICY IF EXISTS ps_select_all ON platform_settings`,
    `CREATE POLICY ps_select_all ON platform_settings FOR SELECT USING (true)`,
    `DROP POLICY IF EXISTS ps_admin_all ON platform_settings`,
    `CREATE POLICY ps_admin_all ON platform_settings FOR ALL USING (is_admin())`,
  ]) {
    await tx.unsafe(stmt);
  }

  // ── min-price sync ─────────────────────────────────────────────────
  // Keeping practitioner_profiles.price as the cheapest APPROVED block means
  // the discovery filter, sort and price slider need no changes at all.
  await tx.unsafe(`
    CREATE OR REPLACE FUNCTION sync_practitioner_min_price() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
    DECLARE target uuid;
    BEGIN
      target := COALESCE(NEW.practitioner_id, OLD.practitioner_id);
      UPDATE practitioner_profiles p
         SET price = COALESCE((
               SELECT MIN(t.price) FROM practitioner_treatment_types t
               WHERE t.practitioner_id = target AND t.status = 'approved'
             ), p.price),
             updated_at = now()
       WHERE p.id = target;
      RETURN NULL;
    END $$;
  `);
  await tx.unsafe(`DROP TRIGGER IF EXISTS ptt_sync_min_price ON practitioner_treatment_types`);
  await tx.unsafe(`
    CREATE TRIGGER ptt_sync_min_price
    AFTER INSERT OR UPDATE OR DELETE ON practitioner_treatment_types
    FOR EACH ROW EXECUTE FUNCTION sync_practitioner_min_price()
  `);
});

// ── migrate existing practitioners ───────────────────────────────────
const pending = await sql`
  SELECT pp.id, pp.price, pp.domain_ids, pp.specialty_ids, pp.verification_status
  FROM practitioner_profiles pp
  WHERE NOT EXISTS (
    SELECT 1 FROM practitioner_treatment_types t WHERE t.practitioner_id = pp.id
  )
`;
let migrated = 0;
for (const p of pending) {
  const domainId = (p.domain_ids && p.domain_ids[0]) || null;
  if (!domainId) continue; // nothing to name the block after
  await sql`
    INSERT INTO practitioner_treatment_types
      (practitioner_id, domain_id, specialty_ids, price, status)
    VALUES (${p.id}, ${domainId}, ${p.specialty_ids ?? []}, ${p.price},
            ${p.verification_status === "approved" ? "approved" : "pending"})
  `;
  migrated++;
}

const [{ n }] = await sql`SELECT count(*)::int n FROM practitioner_treatment_types`;
console.log(`migrated ${migrated} practitioner(s); ${n} treatment-type block(s) total`);

await sql.end();
