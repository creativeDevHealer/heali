-- The client, 2026-09-14.
--
-- 1. A "customer chooses" package: the buyer picks, at checkout, the field the
--    package is for — Heali All, a whole treatment type, or one specialty —
--    and the purchase is then limited to it exactly like a specialist package.
--    The Starter package (חבילת היכרות) is the first of these, so it carries
--    no fixed limit of its own.
ALTER TABLE public.treatment_packages
  ADD COLUMN IF NOT EXISTS buyer_chooses_scope boolean NOT NULL DEFAULT false;

UPDATE public.treatment_packages
   SET buyer_chooses_scope = true,
       domain_ids = '{}',
       specialty_ids = '{}'
 WHERE name = 'חבילת היכרות';

-- 2. There is no minimum number of sessions any more: a package is sold with
--    exactly the sessions the admin set on it. The 5-session floor lived only
--    in code, so there is no data to change.
