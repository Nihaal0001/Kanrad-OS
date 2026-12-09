-- Security: every row-level-security policy in the Houseware (public) and Cookers (cooker) schemas
-- that applied to the PUBLIC role (so also to the anonymous browser key, which is visible in the
-- website's code) now applies to signed-in users only. Before this, "allow all ... USING (true)"
-- policies let anyone on the internet read, change and delete business data.
-- Server-side code uses the service key (bypasses RLS) or a signed-in session, so the app is unaffected.

DO $fix$
DECLARE
  r record;
  n int := 0;
  leftover int;
BEGIN
  FOR r IN
    SELECT schemaname, tablename, policyname FROM pg_policies
    WHERE schemaname IN ('public', 'cooker')
      AND (roles && ARRAY['public'::name] OR roles && ARRAY['anon'::name])
  LOOP
    EXECUTE format('ALTER POLICY %I ON %I.%I TO authenticated', r.policyname, r.schemaname, r.tablename);
    n := n + 1;
  END LOOP;

  SELECT count(*) INTO leftover FROM pg_policies
  WHERE schemaname IN ('public', 'cooker')
    AND (roles && ARRAY['public'::name] OR roles && ARRAY['anon'::name]);
  IF leftover > 0 THEN RAISE EXCEPTION '% policies are still open to anonymous users', leftover; END IF;

  RAISE NOTICE 'closed % policies to signed-in users only', n;
END
$fix$;
