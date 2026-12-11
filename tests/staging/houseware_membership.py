"""Staging-only regression: a Cookers-only login cannot reach Houseware tables."""
import sys
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import sql

result = sql("""
DO $test$
DECLARE
  u uuid := gen_random_uuid();
  origin text := current_user;
  n bigint;
BEGIN
  BEGIN
    INSERT INTO auth.users (id, aud, role, email) VALUES
      (u, 'authenticated', 'authenticated', 'zz-houseware-rls@example.invalid');
    DELETE FROM public.profiles WHERE auth_id = u;
    INSERT INTO cooker.profiles (full_name, role, auth_id, email, is_active)
      VALUES ('ZQA Houseware RLS', 'qc_head', u, 'zz-houseware-rls@example.invalid', true);

    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config('request.jwt.claim.sub', u::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    IF public.is_houseware_member() THEN RAISE EXCEPTION 'Cookers-only user recognised as Houseware member'; END IF;
    SELECT count(*) INTO n FROM public.materials;
    IF n <> 0 THEN RAISE EXCEPTION 'Cookers-only user read % Houseware materials', n; END IF;
    SELECT count(*) INTO n FROM public.profiles;
    IF n <> 0 THEN RAISE EXCEPTION 'Cookers-only user read % Houseware profiles', n; END IF;
    BEGIN
      INSERT INTO public.materials (sku, name, unit) VALUES ('ZZ-RLS-HW', 'test', 'pcs');
      RAISE EXCEPTION 'Cookers-only user wrote Houseware material';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    EXECUTE format('SET LOCAL ROLE %I', origin);
    RAISE EXCEPTION 'PASS_ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    EXECUTE format('SET LOCAL ROLE %I', origin);
    IF SQLERRM <> 'PASS_ROLLBACK' THEN RAISE; END IF;
  END;
END
$test$;
""")
print('PASS: Cookers-only user cannot read or write Houseware; test rows rolled back')
