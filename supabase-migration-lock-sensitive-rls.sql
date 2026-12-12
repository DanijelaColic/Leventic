-- =============================================================================
-- Zaključavanje osjetljivih tablica (RLS + GRANT)
-- =============================================================================
-- Status: primijenjeno na produkciji (2026-12-12). Ovaj fajl je izvor istine
-- za lokalne / staging okoline i dokumentacija stvarnog produkcijskog stanja.
-- NE pokreći ponovno na produkciji ako su politike i GRANT-ovi već usklađeni.
--
-- Cilj:
--   - orders / settings / checkout_failures: nema politika za anon/authenticated;
--     REVOKE ALL od PUBLIC/anon/authenticated
--   - products: samo javni SELECT (+ GRANT SELECT za anon/authenticated)
--   - service_role zaobilazi RLS i zadržava pristup (Vercel API)
--
-- Ne briše podatke (nema DELETE/TRUNCATE/DROP TABLE).
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1) ORDERS
-- =============================================================================
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Enable read access for all users" ON public.orders;
DROP POLICY IF EXISTS "Enable insert for authenticated users only" ON public.orders;
DROP POLICY IF EXISTS "Enable update for authenticated users only" ON public.orders;
DROP POLICY IF EXISTS "Enable delete for authenticated users only" ON public.orders;

REVOKE ALL ON TABLE public.orders FROM PUBLIC;
REVOKE ALL ON TABLE public.orders FROM anon;
REVOKE ALL ON TABLE public.orders FROM authenticated;

-- =============================================================================
-- 2) SETTINGS
-- =============================================================================
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Enable read access for all users" ON public.settings;
DROP POLICY IF EXISTS "Enable insert for authenticated users only" ON public.settings;
DROP POLICY IF EXISTS "Enable update for authenticated users only" ON public.settings;
DROP POLICY IF EXISTS "Enable delete for authenticated users only" ON public.settings;

REVOKE ALL ON TABLE public.settings FROM PUBLIC;
REVOKE ALL ON TABLE public.settings FROM anon;
REVOKE ALL ON TABLE public.settings FROM authenticated;

-- =============================================================================
-- 3) CHECKOUT_FAILURES
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('public.checkout_failures') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.checkout_failures ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "Service role full access on checkout_failures" ON public.checkout_failures';
    EXECUTE 'REVOKE ALL ON TABLE public.checkout_failures FROM PUBLIC';
    EXECUTE 'REVOKE ALL ON TABLE public.checkout_failures FROM anon';
    EXECUTE 'REVOKE ALL ON TABLE public.checkout_failures FROM authenticated';
  END IF;
END $$;

-- =============================================================================
-- 4) PRODUCTS — javni katalog (SELECT), bez javnog pisanja
-- =============================================================================
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Enable read access for all users" ON public.products;
DROP POLICY IF EXISTS "Public read products" ON public.products;
CREATE POLICY "Public read products"
  ON public.products
  FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "Enable insert for authenticated users only" ON public.products;
DROP POLICY IF EXISTS "Enable update for authenticated users only" ON public.products;
DROP POLICY IF EXISTS "Enable delete for authenticated users only" ON public.products;

REVOKE ALL ON TABLE public.products FROM PUBLIC;
REVOKE ALL ON TABLE public.products FROM anon;
REVOKE ALL ON TABLE public.products FROM authenticated;
GRANT SELECT ON TABLE public.products TO anon;
GRANT SELECT ON TABLE public.products TO authenticated;

COMMIT;

-- =============================================================================
-- Provjera (pokreni odvojeno; bez čitanja redova kupaca)
-- =============================================================================
-- SELECT c.relname, c.relrowsecurity
-- FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
-- WHERE n.nspname = 'public'
--   AND c.relname IN ('orders','settings','products','checkout_failures');
--
-- SELECT tablename, policyname, roles, cmd
-- FROM pg_policies
-- WHERE schemaname = 'public'
--   AND tablename IN ('orders','settings','products','checkout_failures')
-- ORDER BY 1, 2;
--
-- SELECT table_name, grantee, privilege_type
-- FROM information_schema.table_privileges
-- WHERE table_schema = 'public'
--   AND table_name IN ('orders','settings','products','checkout_failures')
--   AND grantee IN ('anon','authenticated','PUBLIC')
-- ORDER BY 1, 2, 3;
