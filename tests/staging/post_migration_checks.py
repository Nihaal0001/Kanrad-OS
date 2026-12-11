"""Run after every migration on STAGING: RLS enabled everywhere, SECURITY DEFINER functions have a fixed search_path,
anon/PUBLIC cannot execute the new functions. Prints violations; exit 1 on any new-object violation."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *

C = Checker()
no_rls = sql("select n.nspname s, c.relname t from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','cooker') and c.relkind='r' and not c.relrowsecurity order by 1,2")
C.check("RLS enabled on every public/cooker table", not no_rls, no_rls)
definer = sql("""select n.nspname s, p.proname f, p.proconfig::text cfg from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','cooker') and p.prosecdef and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) x where x like 'search_path=%')) order by 1,2""")
print("   info SECURITY DEFINER functions without a fixed search_path:", [f"{r['s']}.{r['f']}" for r in definer])
C.check("auth signup trigger pins search_path", not [r for r in definer if r["s"] == "public" and r["f"] == "handle_new_auth_user"], definer)
new_fns = ["reverse_invoice", "can_reverse_invoice", "reverse_order_dispatch", "reverse_dispatch", "can_reverse_dispatch", "_reverse_dispatch_row"]
C.check("new SECURITY DEFINER functions all pin search_path", not [r for r in definer if r["f"] in new_fns], definer)
for fn, args in (("reverse_invoice", "uuid,text"), ("can_reverse_invoice", ""), ("reverse_order_dispatch", "uuid,text"), ("reverse_dispatch", "uuid,text"), ("can_reverse_dispatch", "")):
    for S in ("public", "cooker"):
        r = sql(f"select has_function_privilege('anon','{S}.{fn}({args})','execute') a, has_function_privilege('authenticated','{S}.{fn}({args})','execute') u, has_function_privilege('public','{S}.{fn}({args})','execute') p")[0]
        C.check(f"{S}.{fn}: anon/PUBLIC cannot execute, authenticated can", not r["a"] and not r["p"] and r["u"], r)
for S in ("public", "cooker"):
    r = sql(f"select has_function_privilege('authenticated','{S}._reverse_dispatch_row(uuid,text)','execute') u, has_function_privilege('anon','{S}._reverse_dispatch_row(uuid,text)','execute') a")[0]
    C.check(f"{S}._reverse_dispatch_row is internal (nobody can call it directly)", not r["u"] and not r["a"], r)
anon_tables = sql("select table_schema s, table_name t, privilege_type pr from information_schema.role_table_grants where grantee='anon' and table_schema='cooker' limit 5")
C.check("anon has no grants in the cooker schema", not anon_tables, anon_tables)
missing = [r["relname"] for r in sql("""select c.relname from pg_class c where c.relnamespace='cooker'::regnamespace and c.relkind='r'
  and not exists (select 1 from pg_policies p where p.schemaname='cooker' and p.tablename=c.relname and p.policyname='cooker_members_only' and p.permissive='RESTRICTIVE')""")]
# request_dedupe is service-role only by design (RLS on, no policies, no grants for anon/authenticated)
C.check("every cooker table has the restrictive membership policy (except service-role-only request_dedupe)", missing in ([], ["request_dedupe"]), missing)
rd = sql("select has_table_privilege('authenticated','cooker.request_dedupe','select') or has_table_privilege('authenticated','cooker.request_dedupe','insert') or has_table_privilege('anon','cooker.request_dedupe','select') x")[0]["x"]
C.check("cooker.request_dedupe is closed to anon and authenticated", rd is False, rd)
C.finish()
