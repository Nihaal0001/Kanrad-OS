-- SECURITY HOTFIX: the database itself must enforce Cooker membership.
--
-- Before this, only the app proxy checked for an active cooker profile. Migration 00084 copied the
-- Houseware policies into `cooker` unchanged, so most only asked "is signed in" (auth.uid() IS NOT NULL)
-- or were USING (true). Any signed-in Houseware user could call the Supabase REST API directly with the
-- public anon key and `Accept-Profile: cooker` and read/write Cooker data, including cooker.profiles
-- (self-promotion to admin).
--
-- What this migration does (cooker schema only; Houseware `public` is untouched):
--   1. cooker.is_member() / cooker.is_admin(): narrowly scoped SECURITY DEFINER helpers (see below).
--   2. A RESTRICTIVE policy "cooker_members_only" on EVERY cooker table. Restrictive policies are AND-ed
--      with all permissive ones, so every existing stricter rule (ownership, finance/hr/admin) is kept
--      and nothing can be reached without membership, now or in any future permissive policy.
--   3. Every trivial permissive policy (true / auth.uid() IS NOT NULL) is rewritten to cooker.is_member().
--   4. cooker.profiles and cooker.role_permissions: writes are admin-only; non-admins cannot change their
--      own role / status / login link / pay fields.
--   5. anon loses all access to the cooker schema.
--   6. Self-test (impersonating real roles and JWT identities) inside the migration; any failure aborts it.
--
-- RLS recursion: policies call cooker.is_member(), which reads cooker.profiles. The function is
-- SECURITY DEFINER and owned by the table owner, so that inner read bypasses RLS and never re-enters the
-- profiles policies. It takes no arguments, runs no dynamic SQL, has search_path = '' (every object is
-- schema-qualified) and only returns a boolean about the CALLER (auth.uid()), so it cannot be used to
-- look up anyone else or to do other work.

-- ---------------------------------------------------------------------------------------------
-- 1. Helpers
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cooker.is_member() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $f$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM cooker.profiles p WHERE p.auth_id = auth.uid() AND p.is_active IS DISTINCT FROM false
  )
$f$;

CREATE OR REPLACE FUNCTION cooker.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $f$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM cooker.profiles p WHERE p.auth_id = auth.uid() AND p.is_active IS DISTINCT FROM false AND p.role = 'admin'
  )
$f$;

-- ---------------------------------------------------------------------------------------------
-- 2. Privileges: no anonymous access; helpers callable only by signed-in users and the service role
-- ---------------------------------------------------------------------------------------------
REVOKE ALL ON SCHEMA cooker FROM anon;
REVOKE ALL ON ALL TABLES IN SCHEMA cooker FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA cooker FROM anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cooker FROM PUBLIC, anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA cooker TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA cooker REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA cooker REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA cooker REVOKE ALL ON FUNCTIONS FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA cooker REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- ---------------------------------------------------------------------------------------------
-- 3. cooker.profiles / cooker.role_permissions: the privilege-escalation tables
-- ---------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Authenticated access to profiles" ON cooker.profiles;
CREATE POLICY profiles_read   ON cooker.profiles FOR SELECT TO authenticated USING (cooker.is_member());
CREATE POLICY profiles_insert ON cooker.profiles FOR INSERT TO authenticated WITH CHECK (cooker.is_admin());
CREATE POLICY profiles_delete ON cooker.profiles FOR DELETE TO authenticated USING (cooker.is_admin());
-- A member may edit their own row (name, phone, avatar); an admin may edit any row.
-- The trigger below stops non-admins from touching role / status / pay / login link.
CREATE POLICY profiles_update ON cooker.profiles FOR UPDATE TO authenticated
  USING (cooker.is_admin() OR (cooker.is_member() AND auth_id = auth.uid()))
  WITH CHECK (cooker.is_admin() OR (cooker.is_member() AND auth_id = auth.uid()));

CREATE OR REPLACE FUNCTION cooker.guard_profile_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $f$
BEGIN
  -- auth.uid() is NULL for the service role and for migrations: those are trusted and pass.
  IF auth.uid() IS NOT NULL AND NOT cooker.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.auth_id IS DISTINCT FROM OLD.auth_id
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.department IS DISTINCT FROM OLD.department
       OR NEW.monthly_salary IS DISTINCT FROM OLD.monthly_salary
       OR NEW.tea_allowance IS DISTINCT FROM OLD.tea_allowance
       OR NEW.roll_no IS DISTINCT FROM OLD.roll_no THEN
      RAISE EXCEPTION 'only an admin can change role, status, login link or pay fields' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$f$;
DROP TRIGGER IF EXISTS guard_profile_update ON cooker.profiles;
CREATE TRIGGER guard_profile_update BEFORE UPDATE ON cooker.profiles FOR EACH ROW EXECUTE FUNCTION cooker.guard_profile_update();

DROP POLICY IF EXISTS "Authenticated access to role_permissions" ON cooker.role_permissions;
CREATE POLICY role_permissions_read   ON cooker.role_permissions FOR SELECT TO authenticated USING (cooker.is_member());
CREATE POLICY role_permissions_insert ON cooker.role_permissions FOR INSERT TO authenticated WITH CHECK (cooker.is_admin());
CREATE POLICY role_permissions_update ON cooker.role_permissions FOR UPDATE TO authenticated USING (cooker.is_admin()) WITH CHECK (cooker.is_admin());
CREATE POLICY role_permissions_delete ON cooker.role_permissions FOR DELETE TO authenticated USING (cooker.is_admin());

-- ---------------------------------------------------------------------------------------------
-- 4. Every other trivial permissive policy now requires membership explicitly;
--    then a restrictive membership policy on every table (belt and braces + future-proof)
-- ---------------------------------------------------------------------------------------------
DO $tighten$
DECLARE
  r record;
  n_alter int := 0;
  n_restrict int := 0;
BEGIN
  FOR r IN
    SELECT tablename, policyname, qual, with_check FROM pg_policies
    WHERE schemaname = 'cooker' AND permissive = 'PERMISSIVE'
      AND (qual IN ('true', '(auth.uid() IS NOT NULL)') OR with_check IN ('true', '(auth.uid() IS NOT NULL)'))
  LOOP
    EXECUTE format('ALTER POLICY %I ON cooker.%I%s%s', r.policyname, r.tablename,
      CASE WHEN r.qual IN ('true', '(auth.uid() IS NOT NULL)') THEN ' USING (cooker.is_member())' ELSE '' END,
      CASE WHEN r.with_check IN ('true', '(auth.uid() IS NOT NULL)') THEN ' WITH CHECK (cooker.is_member())' ELSE '' END);
    n_alter := n_alter + 1;
  END LOOP;

  FOR r IN SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'cooker'::regnamespace AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE format('ALTER TABLE cooker.%I ENABLE ROW LEVEL SECURITY', r.relname);
    EXECUTE format('DROP POLICY IF EXISTS cooker_members_only ON cooker.%I', r.relname);
    EXECUTE format('CREATE POLICY cooker_members_only ON cooker.%I AS RESTRICTIVE FOR ALL TO authenticated USING (cooker.is_member()) WITH CHECK (cooker.is_member())', r.relname);
    n_restrict := n_restrict + 1;
  END LOOP;

  RAISE NOTICE 'cooker RLS: % policies rewritten, % tables gated', n_alter, n_restrict;
END
$tighten$;

-- ---------------------------------------------------------------------------------------------
-- 5. Self-test. Impersonates real roles/JWT identities; all test rows are rolled back.
--    Any failed expectation raises and the whole migration is NOT applied.
-- ---------------------------------------------------------------------------------------------
DO $test$
DECLARE
  u_house  uuid := gen_random_uuid();   -- signed-in, no cooker profile (Houseware-only)
  u_off    uuid := gen_random_uuid();   -- cooker profile, inactive
  u_member uuid := gen_random_uuid();   -- cooker profile, active worker
  u_admin  uuid := gen_random_uuid();   -- cooker profile, active admin
  p_member uuid; p_admin uuid;
  n bigint; rc int;
  pub_mat_before bigint; pub_prof_before bigint;
  bad text; ctx text;
  orig_role text := current_user;   -- RESET ROLE could fall back to a weaker session role; switch back explicitly
BEGIN
  SELECT count(*) INTO pub_mat_before FROM public.materials;
  SELECT count(*) INTO pub_prof_before FROM public.profiles;

  -- static checks
  SELECT string_agg(c.relname, ',') INTO bad FROM pg_class c
   WHERE c.relnamespace = 'cooker'::regnamespace AND c.relkind IN ('r', 'p')
     AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'cooker' AND p.tablename = c.relname
                       AND p.policyname = 'cooker_members_only' AND p.permissive = 'RESTRICTIVE');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'tables without the membership policy: %', bad; END IF;

  SELECT string_agg(tablename || '.' || policyname, ',') INTO bad FROM pg_policies
   WHERE schemaname = 'cooker' AND (roles && ARRAY['public'::name, 'anon'::name]);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'cooker policies open to anon/public: %', bad; END IF;

  SELECT string_agg(tablename || '.' || policyname, ',') INTO bad FROM pg_policies
   WHERE schemaname = 'cooker' AND permissive = 'PERMISSIVE'
     AND (qual IN ('true', '(auth.uid() IS NOT NULL)') OR with_check IN ('true', '(auth.uid() IS NOT NULL)'));
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'trivial cooker policies remain: %', bad; END IF;

  IF has_table_privilege('anon', 'cooker.materials', 'SELECT') OR has_schema_privilege('anon', 'cooker', 'USAGE')
     OR has_function_privilege('anon', 'cooker.is_member()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon still has cooker privileges';
  END IF;
  IF (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'cooker.profiles'::regclass) THEN
    RAISE EXCEPTION 'cooker.profiles has FORCE RLS: is_member() would recurse';
  END IF;

  BEGIN  -- everything below is rolled back
    INSERT INTO auth.users (id, aud, role, email) VALUES
      (u_house, 'authenticated', 'authenticated', 'zz-house@example.invalid'),
      (u_off, 'authenticated', 'authenticated', 'zz-off@example.invalid'),
      (u_member, 'authenticated', 'authenticated', 'zz-member@example.invalid'),
      (u_admin, 'authenticated', 'authenticated', 'zz-admin@example.invalid');
    INSERT INTO cooker.profiles (full_name, role, is_active, auth_id, email) VALUES ('zz off', 'worker', false, u_off, 'zz-off@example.invalid');
    INSERT INTO cooker.profiles (full_name, role, is_active, auth_id, email) VALUES ('zz member', 'worker', true, u_member, 'zz-member@example.invalid') RETURNING id INTO p_member;
    INSERT INTO cooker.profiles (full_name, role, is_active, auth_id, email) VALUES ('zz admin', 'admin', true, u_admin, 'zz-admin@example.invalid') RETURNING id INTO p_admin;
    INSERT INTO cooker.materials (sku, name, unit) VALUES ('ZZ-RLS', 'rls test', 'pcs');

    -- ===== unauthenticated (anon key, no login) =====
    SET LOCAL ROLE anon;
    BEGIN PERFORM 1 FROM cooker.materials; RAISE EXCEPTION 'anon could read cooker.materials';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN INSERT INTO cooker.materials (sku, name, unit) VALUES ('ZZ-ANON', 'x', 'pcs'); RAISE EXCEPTION 'anon could write cooker.materials';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN PERFORM 1 FROM cooker.profiles; RAISE EXCEPTION 'anon could read cooker.profiles';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    EXECUTE format('SET LOCAL ROLE %I', orig_role);

    -- ===== signed-in Houseware-only user =====
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u_house, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', u_house::text, true);
    IF cooker.is_member() THEN RAISE EXCEPTION 'houseware-only user is a member'; END IF;
    SELECT count(*) INTO n FROM cooker.materials;  IF n <> 0 THEN RAISE EXCEPTION 'houseware user reads % cooker materials', n; END IF;
    SELECT count(*) INTO n FROM cooker.profiles;   IF n <> 0 THEN RAISE EXCEPTION 'houseware user reads % cooker profiles', n; END IF;
    SELECT count(*) INTO n FROM cooker.role_permissions; IF n <> 0 THEN RAISE EXCEPTION 'houseware user reads cooker role_permissions'; END IF;
    BEGIN INSERT INTO cooker.materials (sku, name, unit) VALUES ('ZZ-H', 'x', 'pcs'); RAISE EXCEPTION 'houseware user inserted a cooker material';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    UPDATE cooker.materials SET name = 'hacked'; GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 0 THEN RAISE EXCEPTION 'houseware user updated cooker materials'; END IF;
    DELETE FROM cooker.materials;               GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 0 THEN RAISE EXCEPTION 'houseware user deleted cooker materials'; END IF;
    BEGIN INSERT INTO cooker.profiles (full_name, role, is_active, auth_id) VALUES ('zz self', 'admin', true, u_house); RAISE EXCEPTION 'houseware user created a cooker admin profile';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    UPDATE cooker.profiles SET role = 'admin'; GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 0 THEN RAISE EXCEPTION 'houseware user updated cooker profiles'; END IF;
    UPDATE cooker.role_permissions SET permission = permission; GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 0 THEN RAISE EXCEPTION 'houseware user updated role_permissions'; END IF;
    EXECUTE format('SET LOCAL ROLE %I', orig_role);

    -- ===== inactive cooker user =====
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u_off, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', u_off::text, true);
    IF cooker.is_member() THEN RAISE EXCEPTION 'inactive user is a member'; END IF;
    SELECT count(*) INTO n FROM cooker.materials; IF n <> 0 THEN RAISE EXCEPTION 'inactive user reads cooker data'; END IF;
    BEGIN INSERT INTO cooker.materials (sku, name, unit) VALUES ('ZZ-OFF', 'x', 'pcs'); RAISE EXCEPTION 'inactive user wrote cooker data';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    EXECUTE format('SET LOCAL ROLE %I', orig_role);

    -- ===== active non-admin member =====
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u_member, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', u_member::text, true);
    IF NOT cooker.is_member() THEN RAISE EXCEPTION 'active member not recognised'; END IF;
    IF cooker.is_admin() THEN RAISE EXCEPTION 'non-admin recognised as admin'; END IF;
    SELECT count(*) INTO n FROM cooker.profiles WHERE auth_id IN (u_member, u_admin);   -- also proves no RLS recursion
    IF n <> 2 THEN RAISE EXCEPTION 'member cannot read profiles (got %)', n; END IF;
    SELECT count(*) INTO n FROM cooker.materials WHERE sku = 'ZZ-RLS'; IF n <> 1 THEN RAISE EXCEPTION 'member cannot read cooker data'; END IF;
    INSERT INTO cooker.materials (sku, name, unit) VALUES ('ZZ-MEMBER', 'member write', 'pcs');
    UPDATE cooker.materials SET name = 'member edit' WHERE sku = 'ZZ-MEMBER'; GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 1 THEN RAISE EXCEPTION 'member cannot update'; END IF;
    UPDATE cooker.profiles SET full_name = 'zz renamed' WHERE auth_id = u_member; GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 1 THEN RAISE EXCEPTION 'member cannot edit own name'; END IF;
    BEGIN UPDATE cooker.profiles SET role = 'admin' WHERE auth_id = u_member; RAISE EXCEPTION 'member promoted self to admin';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN UPDATE cooker.profiles SET is_active = true, monthly_salary = 999999 WHERE auth_id = u_member; RAISE EXCEPTION 'member changed own pay/status';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    UPDATE cooker.profiles SET role = 'admin' WHERE auth_id = u_off; GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 0 THEN RAISE EXCEPTION 'member changed someone else''s role'; END IF;
    BEGIN INSERT INTO cooker.profiles (full_name, role, is_active, auth_id) VALUES ('zz fake admin', 'admin', true, gen_random_uuid()); RAISE EXCEPTION 'member created an admin profile';
    EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN NULL; END;
    DELETE FROM cooker.profiles WHERE auth_id = u_admin; GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 0 THEN RAISE EXCEPTION 'member deleted a profile'; END IF;
    UPDATE cooker.role_permissions SET permission = permission; GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 0 THEN RAISE EXCEPTION 'member edited role_permissions'; END IF;
    EXECUTE format('SET LOCAL ROLE %I', orig_role);

    -- ===== cooker admin =====
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u_admin, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', u_admin::text, true);
    IF NOT cooker.is_admin() THEN RAISE EXCEPTION 'admin not recognised'; END IF;
    UPDATE cooker.profiles SET role = 'production_manager' WHERE id = p_member; GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 1 THEN RAISE EXCEPTION 'admin cannot change a role'; END IF;
    UPDATE cooker.profiles SET is_active = false WHERE id = p_member;           GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 1 THEN RAISE EXCEPTION 'admin cannot deactivate'; END IF;
    UPDATE cooker.role_permissions SET permission = permission WHERE ctid = (SELECT ctid FROM cooker.role_permissions LIMIT 1);
    GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 1 THEN RAISE EXCEPTION 'admin cannot edit role_permissions'; END IF;
    SELECT count(*) INTO n FROM cooker.audit_logs; -- admin-only read policy still works
    EXECUTE format('SET LOCAL ROLE %I', orig_role);

    -- ===== service role (server code) =====
    SET LOCAL ROLE service_role;
    UPDATE cooker.profiles SET role = 'worker' WHERE id = p_admin;  GET DIAGNOSTICS rc = ROW_COUNT; IF rc <> 1 THEN RAISE EXCEPTION 'service role cannot update profiles'; END IF;
    INSERT INTO cooker.materials (sku, name, unit) VALUES ('ZZ-SVC', 'service write', 'pcs');
    SELECT count(*) INTO n FROM cooker.materials WHERE sku LIKE 'ZZ-%'; IF n < 3 THEN RAISE EXCEPTION 'service role cannot read'; END IF;
    EXECUTE format('SET LOCAL ROLE %I', orig_role);

    -- ===== isolation: none of the above touched Houseware =====
    IF (SELECT count(*) FROM public.materials) <> pub_mat_before THEN RAISE EXCEPTION 'MIXING: public.materials changed'; END IF;
    IF EXISTS (SELECT 1 FROM public.materials WHERE sku LIKE 'ZZ-%') THEN RAISE EXCEPTION 'MIXING: cooker material in public'; END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE auth_id IN (u_house, u_off, u_member, u_admin)) THEN
      RAISE NOTICE 'note: an auth.users trigger created public.profiles rows (rolled back with the test)';
    END IF;

    RAISE EXCEPTION 'RLS_TEST_OK_ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS ctx = PG_EXCEPTION_CONTEXT;
    EXECUTE format('SET LOCAL ROLE %I', orig_role);
    IF SQLERRM <> 'RLS_TEST_OK_ROLLBACK' THEN RAISE EXCEPTION 'RLS self-test failed: % [%] %', SQLERRM, SQLSTATE, ctx; END IF;
  END;

  IF EXISTS (SELECT 1 FROM cooker.materials WHERE sku LIKE 'ZZ-%') THEN RAISE EXCEPTION 'test rows were not rolled back'; END IF;
  RAISE NOTICE 'cooker membership RLS verified';
END
$test$;
