// B2B flow — data model for b2b_flow_notes_FORMATTED.pdf.
//
// Organisations are a third account type alongside patient and therapist: an
// org member signs in with their own users row, and org access is granted
// through org_members rather than users.role, so someone can be both a Heali
// patient and an HR manager without the two colliding (#82).
//
// Idempotent — safe to re-run.
import postgres from "postgres";
import { requireEnv } from "./_env.mjs";

const sql = postgres(requireEnv("DATABASE_URL"), { prepare: false });

const statements = [
  // ── Organisation (#14-16) ──────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS organizations (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     legal_name text NOT NULL,
     company_id text NOT NULL,
     trade_name text,
     industry text,
     employee_count integer,
     contact_email text NOT NULL,
     saved_card_token text,
     suspended_at timestamptz,
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now()
   )`,

  // ── Team access (#49-53) ───────────────────────────────────────────
  // Every member has identical, full access — there are no permission levels.
  // The owner flag exists only so the account can't be left with nobody in it.
  `CREATE TABLE IF NOT EXISTS org_members (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
     user_id uuid REFERENCES users(id) ON DELETE CASCADE,
     email text NOT NULL,
     is_owner boolean NOT NULL DEFAULT false,
     invite_token uuid NOT NULL DEFAULT gen_random_uuid(),
     invited_at timestamptz NOT NULL DEFAULT now(),
     joined_at timestamptz,
     UNIQUE (org_id, email)
   )`,
  // Exactly one owner per org.
  `CREATE UNIQUE INDEX IF NOT EXISTS org_members_single_owner
     ON org_members (org_id) WHERE is_owner`,

  // ── Employee roster (#25-28) ───────────────────────────────────────
  // Dedup is by email, which the doc specifies as the unique identifier.
  `CREATE TABLE IF NOT EXISTS org_employees (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
     full_name text NOT NULL,
     email text NOT NULL,
     department text,
     date_of_birth date,
     start_date date,
     created_at timestamptz NOT NULL DEFAULT now(),
     UNIQUE (org_id, email)
   )`,
  // Birthday / work-anniversary filters match on month (#62, #62.1).
  `CREATE INDEX IF NOT EXISTS org_employees_dob_month
     ON org_employees ((EXTRACT(MONTH FROM date_of_birth)))`,
  `CREATE INDEX IF NOT EXISTS org_employees_start_month
     ON org_employees ((EXTRACT(MONTH FROM start_date)))`,

  // ── One-time gifts (#54-70) ────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS org_gift_sends (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
     package_id uuid REFERENCES treatment_packages(id) ON DELETE SET NULL,
     package_label text NOT NULL,
     amount_per_employee numeric(10,2) NOT NULL,
     recipient_count integer NOT NULL,
     total_amount numeric(10,2) NOT NULL,
     send_on date,
     sent_at timestamptz,
     payment_status text NOT NULL DEFAULT 'pending',
     created_by uuid REFERENCES users(id) ON DELETE SET NULL,
     created_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT gift_min_amount CHECK (amount_per_employee >= 150)
   )`,
  // One row per employee in a send. claim_token is what the gift email links
  // to; it's single-use and becomes the credit once claimed (#71-73.1).
  `CREATE TABLE IF NOT EXISTS org_gift_recipients (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     gift_send_id uuid NOT NULL REFERENCES org_gift_sends(id) ON DELETE CASCADE,
     employee_id uuid REFERENCES org_employees(id) ON DELETE SET NULL,
     full_name text NOT NULL,
     email text NOT NULL,
     claim_token uuid NOT NULL DEFAULT gen_random_uuid(),
     claimed_at timestamptz,
     claimed_by uuid REFERENCES users(id) ON DELETE SET NULL,
     credit_id uuid REFERENCES credits(id) ON DELETE SET NULL,
     UNIQUE (gift_send_id, email)
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS org_gift_recipients_token
     ON org_gift_recipients (claim_token)`,

  // ── Monthly retainers (#36-48) ─────────────────────────────────────
  // Start dates are constrained to the 1st so the whole org bills on one
  // boundary (#42) — that's what makes "takes effect next cycle" unambiguous.
  `CREATE TABLE IF NOT EXISTS org_retainer_plans (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
     name text NOT NULL,
     amount_per_employee numeric(10,2) NOT NULL,
     start_date date NOT NULL,
     end_date date NOT NULL,
     cancelled_at timestamptz,
     created_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT retainer_min_amount CHECK (amount_per_employee >= 150),
     CONSTRAINT retainer_starts_on_first CHECK (EXTRACT(DAY FROM start_date) = 1),
     CONSTRAINT retainer_dates_ordered CHECK (end_date > start_date)
   )`,
  // removed_at rather than a delete: an employee taken off a plan keeps any
  // credit already loaded (#44), and we need the history for billing.
  `CREATE TABLE IF NOT EXISTS org_retainer_members (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     plan_id uuid NOT NULL REFERENCES org_retainer_plans(id) ON DELETE CASCADE,
     employee_id uuid NOT NULL REFERENCES org_employees(id) ON DELETE CASCADE,
     added_at timestamptz NOT NULL DEFAULT now(),
     removed_at timestamptz,
     UNIQUE (plan_id, employee_id)
   )`,
  // Each monthly charge, so a failed card (#79) and the invoice history
  // (#35) both have somewhere to live.
  `CREATE TABLE IF NOT EXISTS org_retainer_charges (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     plan_id uuid NOT NULL REFERENCES org_retainer_plans(id) ON DELETE CASCADE,
     billing_month date NOT NULL,
     member_count integer NOT NULL,
     amount numeric(10,2) NOT NULL,
     status text NOT NULL DEFAULT 'pending',
     failure_reason text,
     charged_at timestamptz,
     created_at timestamptz NOT NULL DEFAULT now(),
     UNIQUE (plan_id, billing_month)
   )`,
];

// Org data is readable only by that org's members; all writes go through
// server actions using the service role.
const policies = [
  ["organizations", `id IN (SELECT org_id FROM org_members WHERE user_id = auth.uid())`],
  ["org_members", `org_id IN (SELECT org_id FROM org_members m WHERE m.user_id = auth.uid())`],
  ["org_employees", `org_id IN (SELECT org_id FROM org_members WHERE user_id = auth.uid())`],
  ["org_gift_sends", `org_id IN (SELECT org_id FROM org_members WHERE user_id = auth.uid())`],
  ["org_retainer_plans", `org_id IN (SELECT org_id FROM org_members WHERE user_id = auth.uid())`],
];

await sql.begin(async (tx) => {
  for (const stmt of statements) await tx.unsafe(stmt);

  for (const [table, predicate] of policies) {
    await tx.unsafe(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
    await tx.unsafe(`DROP POLICY IF EXISTS ${table}_select_member ON ${table}`);
    await tx.unsafe(
      `CREATE POLICY ${table}_select_member ON ${table} FOR SELECT USING (${predicate})`
    );
    await tx.unsafe(`DROP POLICY IF EXISTS ${table}_admin_all ON ${table}`);
    await tx.unsafe(`CREATE POLICY ${table}_admin_all ON ${table} FOR ALL USING (is_admin())`);
  }

  // Child tables inherit visibility through their parent.
  for (const [table, parentJoin] of [
    ["org_gift_recipients", `gift_send_id IN (SELECT id FROM org_gift_sends)`],
    ["org_retainer_members", `plan_id IN (SELECT id FROM org_retainer_plans)`],
    ["org_retainer_charges", `plan_id IN (SELECT id FROM org_retainer_plans)`],
  ]) {
    await tx.unsafe(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
    await tx.unsafe(`DROP POLICY IF EXISTS ${table}_select_member ON ${table}`);
    await tx.unsafe(
      `CREATE POLICY ${table}_select_member ON ${table} FOR SELECT USING (${parentJoin})`
    );
    await tx.unsafe(`DROP POLICY IF EXISTS ${table}_admin_all ON ${table}`);
    await tx.unsafe(`CREATE POLICY ${table}_admin_all ON ${table} FOR ALL USING (is_admin())`);
  }
});

const tables = await sql`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema = 'public'
    AND (table_name = 'organizations' OR table_name LIKE 'org\\_%')
  ORDER BY table_name
`;
const policyCount = await sql`
  SELECT count(*)::int AS n FROM pg_policies
  WHERE tablename = 'organizations' OR tablename LIKE 'org\\_%'
`;
console.log("tables:", tables.map((t) => t.table_name).join(", "));
console.log("policies:", policyCount[0].n);

await sql.end();
