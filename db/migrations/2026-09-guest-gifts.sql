-- Client change requests, 2026-09-08 — gifting a package without an account.
--
-- The buyer of a guest gift has no users row, so `buyer_id` becomes optional
-- and the buyer's name and email are kept on the gift itself instead.
--
-- Package prices and the pregnancy / athletes packages were originally part of
-- this migration. They were dropped from it after the admin edited the
-- catalogue directly (2026-09-10), so the catalogue is left exactly as the
-- admin set it.

ALTER TABLE public.package_gifts ALTER COLUMN buyer_id DROP NOT NULL;
ALTER TABLE public.package_gifts ADD COLUMN IF NOT EXISTS buyer_name text;
ALTER TABLE public.package_gifts ADD COLUMN IF NOT EXISTS buyer_email text;

-- Every gift still has someone to answer for it: an account, or an address.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'package_gifts_buyer_present'
  ) THEN
    ALTER TABLE public.package_gifts
      ADD CONSTRAINT package_gifts_buyer_present
      CHECK (buyer_id IS NOT NULL OR buyer_email IS NOT NULL);
  END IF;
END $$;
