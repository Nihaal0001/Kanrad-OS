-- Removes the unrelated Restaurant ERP that was applied to this project on 2026-11-14
-- (migrations 20261114010000_restaurant_erp / 20261114020000_restaurant_client_refs).
-- Only objects named restaurant* are dropped. Kanrad tables and auth.users rows are untouched.

DO $remove$
DECLARE r record;
BEGIN
  -- The sign-up trigger on auth.users that created a restaurant profile for every new login
  DROP TRIGGER IF EXISTS restaurant_on_auth_user_created ON auth.users;

  FOR r IN SELECT c.relname FROM pg_class c
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname LIKE 'restaurant\_%'
  LOOP
    EXECUTE format('DROP TABLE IF EXISTS public.%I CASCADE', r.relname);   -- takes its policies, indexes, constraints
  END LOOP;

  FOR r IN SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'restaurant\_%'
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS public.%I(%s) CASCADE', r.proname, r.args);
  END LOOP;

  -- Nothing restaurant-named may remain in any non-system schema
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE c.relname LIKE 'restaurant%' AND n.nspname NOT IN ('pg_catalog', 'information_schema'))
     OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                WHERE p.proname LIKE 'restaurant%' AND n.nspname NOT IN ('pg_catalog', 'information_schema'))
     OR EXISTS (SELECT 1 FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname LIKE 'restaurant%') THEN
    RAISE EXCEPTION 'restaurant objects still present after removal';
  END IF;
END
$remove$;
