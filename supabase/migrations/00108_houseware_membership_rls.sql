-- A Cookers-only login must not be able to bypass the app and read/write Houseware
-- over PostgREST. Match the active-membership protection already used by Cookers.
CREATE OR REPLACE FUNCTION public.is_houseware_member() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $f$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.auth_id = auth.uid() AND p.is_active IS DISTINCT FROM false
  )
$f$;

CREATE OR REPLACE FUNCTION public.is_houseware_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $f$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.auth_id = auth.uid() AND p.is_active IS DISTINCT FROM false AND p.role = 'admin'
  )
$f$;

REVOKE ALL ON FUNCTION public.is_houseware_member() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_houseware_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_houseware_member(), public.is_houseware_admin() TO authenticated, service_role;

DROP POLICY IF EXISTS "Authenticated access to profiles" ON public.profiles;
CREATE POLICY profiles_read ON public.profiles FOR SELECT TO authenticated USING (public.is_houseware_member());
CREATE POLICY profiles_insert ON public.profiles FOR INSERT TO authenticated WITH CHECK (public.is_houseware_admin());
CREATE POLICY profiles_delete ON public.profiles FOR DELETE TO authenticated USING (public.is_houseware_admin());
CREATE POLICY profiles_update ON public.profiles FOR UPDATE TO authenticated
  USING (public.is_houseware_admin() OR (public.is_houseware_member() AND auth_id = auth.uid()))
  WITH CHECK (public.is_houseware_admin() OR (public.is_houseware_member() AND auth_id = auth.uid()));

CREATE OR REPLACE FUNCTION public.guard_houseware_profile_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $f$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_houseware_admin() THEN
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
DROP TRIGGER IF EXISTS guard_houseware_profile_update ON public.profiles;
CREATE TRIGGER guard_houseware_profile_update BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_houseware_profile_update();

DROP POLICY IF EXISTS "Authenticated access to role_permissions" ON public.role_permissions;
CREATE POLICY role_permissions_read ON public.role_permissions FOR SELECT TO authenticated USING (public.is_houseware_member());
CREATE POLICY role_permissions_insert ON public.role_permissions FOR INSERT TO authenticated WITH CHECK (public.is_houseware_admin());
CREATE POLICY role_permissions_update ON public.role_permissions FOR UPDATE TO authenticated
  USING (public.is_houseware_admin()) WITH CHECK (public.is_houseware_admin());
CREATE POLICY role_permissions_delete ON public.role_permissions FOR DELETE TO authenticated USING (public.is_houseware_admin());

-- RESTRICTIVE policies are AND-ed with existing permissive policies. TO PUBLIC
-- also gates policies that formerly granted anonymous access.
DO $gate$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.relname);
    EXECUTE format('DROP POLICY IF EXISTS houseware_members_only ON public.%I', r.relname);
    EXECUTE format('CREATE POLICY houseware_members_only ON public.%I AS RESTRICTIVE FOR ALL TO PUBLIC USING (public.is_houseware_member()) WITH CHECK (public.is_houseware_member())', r.relname);
  END LOOP;
END
$gate$;

-- Fail the migration if a current table was not gated.
DO $verify$
DECLARE missing text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO missing FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
    AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public'
      AND p.tablename = c.relname AND p.policyname = 'houseware_members_only'
      AND p.permissive = 'RESTRICTIVE');
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'Houseware tables without member gate: %', missing; END IF;
END
$verify$;
