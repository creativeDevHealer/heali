-- The client's answers, 2026-09-11.
--
-- 1. Payouts — Heali keeps a 25% commission on an individual session and
--    charges VAT on it; a package session pays a fixed ₪150 (+ VAT to a
--    VAT-registered therapist). The VAT rate is its own setting, so a rate
--    change is one edit in /admin/finance. The old "therapist share" setting
--    (70%) is superseded by the commission and nothing reads it any more.
INSERT INTO public.platform_settings (key, value, updated_at)
VALUES ('heali_commission_percent', '25'::jsonb, now()),
       ('vat_percent', '18'::jsonb, now())
ON CONFLICT (key) DO NOTHING;

DELETE FROM public.platform_settings WHERE key = 'percentage_therapist_share';

-- 2. Every package is ₪250 a session, the couples package included.
UPDATE public.treatment_packages
   SET price_per_treatment = 250
 WHERE price_per_treatment <> 250;

-- 3. "ספרטאים" was a typo for "ספורטאים" (athletes). The English names of this
--    package and the pregnancy one were placeholders left from the seed data.
UPDATE public.treatment_packages
   SET name = 'חבילת ספורטאים', name_en = 'Athletes package'
 WHERE name = 'חבילת ספרטאים';

UPDATE public.treatment_packages
   SET name_en = 'HEALI Pregnancy'
 WHERE name = 'HEALI הריון' AND name_en = 'Premium package';

-- 4. Specialist packages can be used only with therapists in their field;
--    Heali All ("כל הטיפולים") stays open to every therapist. Matched by
--    specialty name because ids differ between databases, and only packages
--    with no limit yet are touched, so an admin's own choice is never
--    overwritten. "חבילת היכרות" is left open until the client says which
--    field it belongs to.
UPDATE public.treatment_packages p
   SET specialty_ids = s.ids,
       domain_ids = s.domains
  FROM (
    SELECT m.package_name,
           array_agg(sp.id) AS ids,
           array_agg(DISTINCT sp.domain_id) AS domains
      FROM (VALUES
             ('חבילה זוגית', 'טיפול זוגי'),
             ('חבילת ספורטאים', 'עיסוי ספורט'),
             ('HEALI הריון', 'רפלקסולוגיה לנשים בהריון')
           ) AS m(package_name, specialty_name)
      JOIN public.specialties sp
        ON sp.name = m.specialty_name AND sp.is_active
     GROUP BY m.package_name
  ) s
 WHERE p.name = s.package_name
   AND cardinality(p.specialty_ids) = 0
   AND cardinality(p.domain_ids) = 0;
