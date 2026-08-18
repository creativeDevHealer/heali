/**
 * Patient package ownership and gifting — patient notes P60–P64.
 *
 * `patient_packages` is a wallet of sessions, not of money: a package is bought
 * once and drawn down one session at a time. The package's name, price and
 * treatment types are snapshotted onto the row, because an admin editing the
 * catalogue must not retroactively change what someone already paid for
 * (P60.1).
 *
 * `package_gifts` is the send record. It mirrors the B2B gift claim: a
 * single-use token, claimable only once, that materialises a `patient_packages`
 * row in the recipient's wallet (P63).
 */
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

const statements = [
  `CREATE TABLE IF NOT EXISTS patient_packages (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     patient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     package_id uuid REFERENCES treatment_packages(id) ON DELETE SET NULL,
     package_name text NOT NULL,
     -- Empty means "Heali All": no treatment-type restriction (P60.1 type 1).
     domain_ids uuid[] NOT NULL DEFAULT '{}',
     total_sessions integer NOT NULL,
     remaining_sessions integer NOT NULL,
     price_per_session numeric(10,2) NOT NULL,
     source text NOT NULL DEFAULT 'self',
     created_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT patient_package_sessions CHECK (total_sessions > 0),
     CONSTRAINT patient_package_remaining CHECK (remaining_sessions >= 0 AND remaining_sessions <= total_sessions),
     CONSTRAINT patient_package_source CHECK (source IN ('self','gift','org'))
   )`,
  `CREATE INDEX IF NOT EXISTS patient_packages_owner
     ON patient_packages (patient_id, remaining_sessions)`,

  `CREATE TABLE IF NOT EXISTS package_gifts (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     buyer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     package_id uuid REFERENCES treatment_packages(id) ON DELETE SET NULL,
     package_name text NOT NULL,
     domain_ids uuid[] NOT NULL DEFAULT '{}',
     sessions integer NOT NULL,
     price_per_session numeric(10,2) NOT NULL,
     recipient_name text NOT NULL,
     delivery_method text NOT NULL,
     recipient_contact text NOT NULL,
     -- Null means "send immediately"; a date defers to the scheduled job.
     send_on date,
     sent_at timestamptz,
     personal_message text,
     claim_token uuid NOT NULL DEFAULT gen_random_uuid(),
     claimed_at timestamptz,
     claimed_by uuid REFERENCES users(id) ON DELETE SET NULL,
     patient_package_id uuid REFERENCES patient_packages(id) ON DELETE SET NULL,
     created_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT package_gift_delivery CHECK (delivery_method IN ('email','sms')),
     CONSTRAINT package_gift_sessions CHECK (sessions > 0),
     CONSTRAINT package_gift_message_length CHECK (char_length(coalesce(personal_message, '')) <= 200)
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS package_gifts_token ON package_gifts (claim_token)`,

  // Booking gains the package it was paid from, so a cancellation can put the
  // session back and the checkout validation has something to record.
  `ALTER TABLE bookings ADD COLUMN IF NOT EXISTS patient_package_id uuid
     REFERENCES patient_packages(id) ON DELETE SET NULL`,

  `ALTER TABLE patient_packages ENABLE ROW LEVEL SECURITY`,
  `DROP POLICY IF EXISTS pp_select_own ON patient_packages`,
  `CREATE POLICY pp_select_own ON patient_packages
     FOR SELECT TO authenticated
     USING (patient_id = auth.uid() OR public.is_admin())`,

  `ALTER TABLE package_gifts ENABLE ROW LEVEL SECURITY`,
  // The buyer sees what they sent; the claimer sees what they claimed. Lookup
  // by token happens server-side on the service role, so an unclaimed gift is
  // not readable by guessing.
  `DROP POLICY IF EXISTS pg_select_own ON package_gifts`,
  `CREATE POLICY pg_select_own ON package_gifts
     FOR SELECT TO authenticated
     USING (buyer_id = auth.uid() OR claimed_by = auth.uid() OR public.is_admin())`,
];

try {
  await sql.begin(async (tx) => {
    for (const statement of statements) {
      await tx.unsafe(statement);
      console.log("ok:", statement.split("\n")[0].slice(0, 70));
    }
  });
  console.log("\npatient package + gifting schema ready.");
} catch (err) {
  console.error("failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
