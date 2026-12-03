-- Cooker portal: an exact structural replica of the Houseware ERP in its own schema.
--
-- Cloned from the LIVE catalog (not replayed from old migrations), so objects created outside
-- migrations (e.g. stock_batches) are included. Everything lands in schema "cooker"; nothing in
-- "public" is touched. Only logins (auth.users) are shared — profiles/role_permissions are cloned too,
-- so each portal has its own roles, HR data and access list.
--
-- NOTE: the live database also holds an unrelated Restaurant ERP (restaurant_* tables/functions,
-- migrations 20261114010000 / 20261114020000). It is deliberately EXCLUDED from the clone.
--
-- Safety rules this script enforces (it aborts and rolls back everything if any is broken):
--   * every cloned table/FK/trigger/policy/function points at "cooker", never "public"
--   * every cloned function runs with search_path = cooker, extensions (public is NOT on it), so a
--     missing table fails loudly instead of silently reading Houseware data
-- Undo: DROP SCHEMA cooker CASCADE;

CREATE SCHEMA IF NOT EXISTS cooker;

DO $clone$
DECLARE
  r record;
  def text;
  old_path text := current_setting('search_path');
  n_tables int := 0; n_fks int := 0; n_funcs int := 0; n_trigs int := 0; n_pols int := 0;
  bad text;
BEGIN
  SET LOCAL check_function_bodies = off;
  -- Empty search_path makes pg_get_*def print fully-qualified names we can rewrite safely.
  PERFORM set_config('search_path', '', true);

  -- 1. Tables (columns, defaults, generated columns, CHECKs, PK/unique/other indexes, comments)
  FOR r IN
    SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND NOT c.relispartition
      AND c.relname NOT LIKE 'restaurant\_%'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
    ORDER BY c.relname
  LOOP
    EXECUTE format('CREATE TABLE cooker.%I (LIKE public.%I INCLUDING ALL)', r.relname, r.relname);
    n_tables := n_tables + 1;
  END LOOP;

  -- 2. Foreign keys -> point at the cooker copy of the referenced table
  FOR r IN
    SELECT con.conname, cl.relname AS tbl, pg_get_constraintdef(con.oid) AS def
    FROM pg_constraint con JOIN pg_class cl ON cl.oid = con.conrelid
    WHERE con.contype = 'f' AND cl.relnamespace = 'public'::regnamespace
      AND EXISTS (SELECT 1 FROM pg_class x WHERE x.relname = cl.relname AND x.relnamespace = 'cooker'::regnamespace)
  LOOP
    def := replace(r.def, 'REFERENCES public.', 'REFERENCES cooker.');
    EXECUTE format('ALTER TABLE cooker.%I ADD CONSTRAINT %I %s', r.tbl, r.conname, def);
    n_fks := n_fks + 1;
  END LOOP;

  -- 3. Functions (not extension-owned) -> cooker copies; every "public." reference becomes "cooker."
  FOR r IN
    SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) AS args, pg_get_functiondef(p.oid) AS fdef
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
      AND p.proname NOT LIKE 'restaurant\_%'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    def := replace(r.fdef, 'public.', 'cooker.');
    EXECUTE def;
    EXECUTE format('ALTER FUNCTION cooker.%I(%s) SET search_path = cooker, extensions', r.proname, r.args);
    n_funcs := n_funcs + 1;
  END LOOP;

  -- 4. Reference data every portal needs on day one (config, not business data)
  INSERT INTO cooker.role_permissions SELECT * FROM public.role_permissions;
  INSERT INTO cooker.chart_of_accounts SELECT * FROM public.chart_of_accounts;
  INSERT INTO cooker.hsn_master SELECT * FROM public.hsn_master;
  INSERT INTO cooker.production_stages SELECT * FROM public.production_stages;
  INSERT INTO cooker.expense_categories SELECT * FROM public.expense_categories;
  -- Logins that may use the cooker portal: the active admins (grant others later, per person)
  INSERT INTO cooker.profiles SELECT * FROM public.profiles WHERE role = 'admin' AND is_active;

  -- 5. Triggers
  FOR r IN
    SELECT t.tgname, pg_get_triggerdef(t.oid) AS tdef
    FROM pg_trigger t JOIN pg_class cl ON cl.oid = t.tgrelid
    WHERE NOT t.tgisinternal AND cl.relnamespace = 'public'::regnamespace
      AND EXISTS (SELECT 1 FROM pg_class x WHERE x.relname = cl.relname AND x.relnamespace = 'cooker'::regnamespace)
  LOOP
    def := replace(replace(r.tdef, ' ON public.', ' ON cooker.'), 'EXECUTE FUNCTION public.', 'EXECUTE FUNCTION cooker.');
    def := replace(def, 'EXECUTE PROCEDURE public.', 'EXECUTE PROCEDURE cooker.');
    EXECUTE def;
    n_trigs := n_trigs + 1;
  END LOOP;

  -- 6. Row level security + policies
  FOR r IN
    SELECT cl.relname, cl.relrowsecurity, cl.relforcerowsecurity FROM pg_class cl
    WHERE cl.relnamespace = 'public'::regnamespace AND cl.relkind = 'r'
      AND EXISTS (SELECT 1 FROM pg_class x WHERE x.relname = cl.relname AND x.relnamespace = 'cooker'::regnamespace)
  LOOP
    IF r.relrowsecurity THEN EXECUTE format('ALTER TABLE cooker.%I ENABLE ROW LEVEL SECURITY', r.relname); END IF;
    IF r.relforcerowsecurity THEN EXECUTE format('ALTER TABLE cooker.%I FORCE ROW LEVEL SECURITY', r.relname); END IF;
  END LOOP;

  FOR r IN SELECT * FROM pg_policies WHERE schemaname = 'public'
           AND EXISTS (SELECT 1 FROM pg_class x WHERE x.relname = tablename AND x.relnamespace = 'cooker'::regnamespace)
  LOOP
    EXECUTE format('CREATE POLICY %I ON cooker.%I AS %s FOR %s TO %s%s%s',
      r.policyname, r.tablename, r.permissive, r.cmd,
      (SELECT string_agg(CASE WHEN x = 'public' THEN 'public' ELSE quote_ident(x) END, ', ') FROM unnest(r.roles) x),
      CASE WHEN r.qual IS NOT NULL THEN ' USING (' || replace(r.qual, 'public.', 'cooker.') || ')' ELSE '' END,
      CASE WHEN r.with_check IS NOT NULL THEN ' WITH CHECK (' || replace(r.with_check, 'public.', 'cooker.') || ')' ELSE '' END);
    n_pols := n_pols + 1;
  END LOOP;

  -- 7. Safety checks: nothing in cooker may depend on a public object
  SELECT string_agg(DISTINCT desc_, '; ') INTO bad FROM (
    -- FKs pointing outside cooker (other than auth)
    SELECT 'FK ' || con.conname || ' -> ' || nr.nspname || '.' || rc.relname AS desc_
      FROM pg_constraint con
      JOIN pg_class cl ON cl.oid = con.conrelid AND cl.relnamespace = 'cooker'::regnamespace
      JOIN pg_class rc ON rc.oid = con.confrelid JOIN pg_namespace nr ON nr.oid = rc.relnamespace
      WHERE con.contype = 'f' AND nr.nspname NOT IN ('cooker', 'auth')
    UNION ALL
    -- triggers running a function that is not in cooker
    SELECT 'trigger ' || t.tgname || ' runs ' || pn.nspname || '.' || p.proname
      FROM pg_trigger t JOIN pg_class cl ON cl.oid = t.tgrelid AND cl.relnamespace = 'cooker'::regnamespace
      JOIN pg_proc p ON p.oid = t.tgfoid JOIN pg_namespace pn ON pn.oid = p.pronamespace
      WHERE NOT t.tgisinternal AND pn.nspname <> 'cooker'
    UNION ALL
    -- defaults / CHECKs / policies bound to public functions or sequences
    SELECT 'object depends on public.' || coalesce(p.proname, s.relname)
      FROM pg_depend d
      LEFT JOIN pg_proc p ON d.refclassid = 'pg_proc'::regclass AND p.oid = d.refobjid AND p.pronamespace = 'public'::regnamespace
      LEFT JOIN pg_class s ON d.refclassid = 'pg_class'::regclass AND s.oid = d.refobjid AND s.relkind = 'S' AND s.relnamespace = 'public'::regnamespace
      WHERE d.classid IN ('pg_attrdef'::regclass, 'pg_constraint'::regclass, 'pg_policy'::regclass)
        AND (p.oid IS NOT NULL OR s.oid IS NOT NULL)
        AND EXISTS (
          SELECT 1 FROM pg_attrdef ad JOIN pg_class acl ON acl.oid = ad.adrelid
          WHERE d.classid = 'pg_attrdef'::regclass AND ad.oid = d.objid AND acl.relnamespace = 'cooker'::regnamespace
          UNION ALL
          SELECT 1 FROM pg_constraint c2 JOIN pg_class ccl ON ccl.oid = c2.conrelid
          WHERE d.classid = 'pg_constraint'::regclass AND c2.oid = d.objid AND ccl.relnamespace = 'cooker'::regnamespace
          UNION ALL
          SELECT 1 FROM pg_policy pol JOIN pg_class pcl ON pcl.oid = pol.polrelid
          WHERE d.classid = 'pg_policy'::regclass AND pol.oid = d.objid AND pcl.relnamespace = 'cooker'::regnamespace)
    UNION ALL
    -- function bodies still naming public
    SELECT 'function cooker.' || p.proname || ' still mentions public.'
      FROM pg_proc p WHERE p.pronamespace = 'cooker'::regnamespace AND p.prosrc ILIKE '%public.%'
  ) x(desc_);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'cooker clone would mix with public: %', bad;
  END IF;

  PERFORM set_config('search_path', old_path, true);
  RAISE NOTICE 'cooker schema created: % tables, % foreign keys, % functions, % triggers, % policies',
    n_tables, n_fks, n_funcs, n_trigs, n_pols;
END
$clone$;

-- Same access model as public (RLS still decides who sees what)
GRANT USAGE ON SCHEMA cooker TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA cooker TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA cooker TO anon, authenticated, service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA cooker TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA cooker GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA cooker GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA cooker GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
