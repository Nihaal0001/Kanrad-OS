#!/usr/bin/env python3
"""Upgrade rehearsal on STAGING ONLY: reset the staging database, rebuild it to the production migration level
(00001-00094 + the PO approval migration), load legacy-shaped data, then apply 00095+ and prove nothing was lost.
DESTRUCTIVE to staging data (never production: refuses the production ref). Usage: upgrade_from_00094.py [--yes]"""
import os, subprocess, sys, json
sys.path.insert(0, os.path.dirname(__file__))
import apply_migrations as am            # asserts staging, loads helpers (query, migrations)
assert am.REF != am.PROD
if "--yes" not in sys.argv: sys.exit("This wipes the STAGING database (not production). Re-run with --yes.")
q = am.query
def run(*a): 
    r = subprocess.run([sys.executable, os.path.join(os.path.dirname(__file__), "apply_migrations.py"), *a], capture_output=True, text=True); print(r.stdout.strip().splitlines()[-1] if r.stdout.strip() else r.stderr[-300:]); assert r.returncode == 0, r.stdout[-500:]

print("== reset staging schemas")
q("drop schema if exists cooker cascade; drop schema if exists public cascade; create schema public; "
  "grant usage on schema public to postgres, anon, authenticated, service_role; "
  "alter default privileges in schema public grant all on tables to postgres, anon, authenticated, service_role; "
  "alter default privileges in schema public grant all on sequences to postgres, anon, authenticated, service_role; "
  "alter default privileges in schema public grant all on functions to postgres, anon, authenticated, service_role; "
  "delete from supabase_migrations.schema_migrations")
print("== rebuild to the production level (00001-00094 + po approval)")
run("--through", "94"); run("--from", "20000101000011", "--through", "20000101000011")
q("update supabase_migrations.schema_migrations set version = version where false")

print("== legacy data in the 00094 shape")
env = {l.split("=",1)[0]: l.rstrip("\n").split("=",1)[1].strip('"') for l in open(os.path.join(am.root, ".env.staging")) if "=" in l}
for S in ("public", "cooker"):
    q(f"""insert into {S}.profiles (auth_id, full_name, role, email)
          select id, 'ZQA ' || split_part(email,'@',1), case when email like 'zqa.admin%' then 'admin' when email like 'zqa.finance%' then 'inventory_manager' else 'worker' end, email
            from auth.users where email like 'zqa.%@example.invalid' on conflict do nothing;""")
    q(f"""insert into {S}.customers (name, company) values ('ZQA-UPG Customer','ZQA-UPG Co');
          insert into {S}.invoices (invoice_number, customer_name, subtotal, tax_rate, status, issue_date, due_date, notes) values ('', 'ZQA-UPG Customer', 1000, 18, 'draft', '2026-12-01', '2026-12-31', 'ZQA-UPG legacy');
          insert into {S}.invoices (invoice_number, customer_name, subtotal, tax_rate, status, issue_date, due_date, notes) values ('', 'ZQA-UPG Customer', 500, 0, 'draft', '2026-12-02', '2027-01-01', 'ZQA-UPG legacy');
          update {S}.invoices set status = 'sent' where notes = 'ZQA-UPG legacy';
          insert into {S}.payments (invoice_id, amount, method, payment_date) select id, 200, 'cash', '2026-12-03' from {S}.invoices where notes = 'ZQA-UPG legacy' and subtotal = 1000;
          insert into {S}.request_dedupe (key) values ('00000000-0000-4000-8000-000000000001:createInvoice:legacy-{S}');""")
def snap():
    out = {}
    for S in ("public", "cooker"):
        out[S] = q(f"select (select count(*) from {S}.invoices where notes='ZQA-UPG legacy') inv, (select coalesce(sum(amount),0) from {S}.payments p join {S}.invoices i on i.id=p.invoice_id where i.notes='ZQA-UPG legacy') paid, (select count(*) from {S}.request_dedupe) dedupe, (select count(*) from {S}.profiles) profiles")[0]
    return out
before = snap(); print("before:", json.dumps(before))

print("== upgrade: apply 00095 onward")
run("--from", "95", "--through", "999")
after = snap(); print("after: ", json.dumps(after))
bad = [f"{S}.{k}" for S in before for k in ("inv", "paid", "dedupe", "profiles") if str(before[S][k]) != str(after[S][k])]
print("legacy data preserved" if not bad else f"DATA CHANGED: {bad}")
st = q("select status, count(*) n from public.request_dedupe group by 1")
print("legacy request_dedupe rows after upgrade (status):", st)
sys.exit(1 if bad else 0)
