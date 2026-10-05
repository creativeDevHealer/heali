-- Order numbers for package purchases and gifts — client notes 2026-10-04:
-- "we bought packages and got no order confirmation with a number".
--
-- One short sequential number shared by patient_packages and package_gifts, so
-- a number quoted to support names exactly one order. The app shows it as
-- "HL-100245" (lib/packages/order-number.ts) in the confirmation email, the
-- wallet and "my packages". Until this runs the app derives a number from the
-- row id ("HL-3F9A1C2B"), so nothing breaks before it is applied; afterwards
-- rows created before it keep the backfilled number below, not the derived one.
--
-- Idempotent: every statement can run again. The backfill only numbers rows
-- that have no number yet, continuing after the highest number already given.

-- 1. The shared sequence. Six digits from the start, so the numbers look alike.
CREATE SEQUENCE IF NOT EXISTS public.package_order_number_seq START WITH 100001;

-- 2. The columns, without a default yet, so the backfill decides the order.
ALTER TABLE public.patient_packages ADD COLUMN IF NOT EXISTS order_number bigint;
ALTER TABLE public.package_gifts    ADD COLUMN IF NOT EXISTS order_number bigint;

-- 3. Backfill existing rows in purchase order (both tables interleaved by
--    created_at), continuing from the highest number in use.
WITH unnumbered AS (
  SELECT 'pkg'::text AS kind, id, created_at FROM public.patient_packages WHERE order_number IS NULL
  UNION ALL
  SELECT 'gift'::text, id, created_at FROM public.package_gifts WHERE order_number IS NULL
),
base AS (
  SELECT GREATEST(
    100000,
    COALESCE((SELECT max(order_number) FROM public.patient_packages), 0),
    COALESCE((SELECT max(order_number) FROM public.package_gifts), 0)
  ) AS start_at
),
numbered AS (
  SELECT u.kind, u.id, b.start_at + row_number() OVER (ORDER BY u.created_at, u.id) AS n
  FROM unnumbered u CROSS JOIN base b
),
set_pkg AS (
  UPDATE public.patient_packages p
     SET order_number = numbered.n
    FROM numbered
   WHERE numbered.kind = 'pkg' AND numbered.id = p.id
  RETURNING p.id
)
UPDATE public.package_gifts g
   SET order_number = numbered.n
  FROM numbered
 WHERE numbered.kind = 'gift' AND numbered.id = g.id;

-- 4. The sequence carries on after the backfill, and never moves backwards
--    (on a re-run it may already be past every backfilled number).
DO $$
DECLARE
  highest bigint;
  seq_last bigint;
  seq_called boolean;
BEGIN
  SELECT GREATEST(
           COALESCE((SELECT max(order_number) FROM public.patient_packages), 0),
           COALESCE((SELECT max(order_number) FROM public.package_gifts), 0)
         )
    INTO highest;
  SELECT last_value, is_called INTO seq_last, seq_called FROM public.package_order_number_seq;
  IF highest > 0 AND highest >= (CASE WHEN seq_called THEN seq_last ELSE seq_last - 1 END) THEN
    PERFORM setval('public.package_order_number_seq', highest, true);
  END IF;
END $$;

-- 5. Every new row is numbered by the database — lib/packages/fulfil.ts reads
--    it back with the row.
ALTER TABLE public.patient_packages
  ALTER COLUMN order_number SET DEFAULT nextval('public.package_order_number_seq');
ALTER TABLE public.package_gifts
  ALTER COLUMN order_number SET DEFAULT nextval('public.package_order_number_seq');

-- 6. A number names one order: unique within each table (the shared sequence
--    keeps them apart across the two).
CREATE UNIQUE INDEX IF NOT EXISTS patient_packages_order_number_key
  ON public.patient_packages (order_number);
CREATE UNIQUE INDEX IF NOT EXISTS package_gifts_order_number_key
  ON public.package_gifts (order_number);

-- 7. Support looks orders up by number; set by the database only. The tables
--    are service-role only (RLS on, no client writes), so no policy changes.
COMMENT ON COLUMN public.patient_packages.order_number IS
  'Shared with package_gifts.order_number; shown as HL-<n> (lib/packages/order-number.ts).';
COMMENT ON COLUMN public.package_gifts.order_number IS
  'Shared with patient_packages.order_number; shown as HL-<n> (lib/packages/order-number.ts).';
