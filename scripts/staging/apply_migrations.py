#!/usr/bin/env python3
"""Apply supabase/migrations/*.sql to the STAGING project, in migration-number order.

Safety: the target project comes only from .env.staging and the script refuses to run against production.
Usage: apply_migrations.py [--from NUMBER] [--through NUMBER] [--only-new FILE...]
No secrets are printed.
"""
import base64, json, os, re, subprocess, sys, urllib.request, urllib.error

PROD = "bdskmkfubdmmzvntzzgu"
root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
env = dict(l.rstrip("\n").split("=", 1) for l in open(os.path.join(root, ".env.staging")) if "=" in l)
REF = env["STAGING_REF"]
assert REF != PROD and PROD not in env.get("NEXT_PUBLIC_SUPABASE_URL", ""), "refusing: target is production"
tok = base64.b64decode(subprocess.check_output(["security", "find-generic-password", "-s", "Supabase CLI", "-a", "supabase", "-w"]).decode().strip().replace("go-keyring-base64:", "")).decode()

def query(sql):
    URL = f"https://api.supabase.com/v1/projects/{REF}/database/query"; TOK = tok; SQL = sql
    # curl, not urllib: urllib stalls against this endpoint on some networks
    p = subprocess.run(["curl", "-s", "-m", "300", "-X", "POST", URL, "-H", "Authorization: Bearer " + TOK, "-H", "Content-Type: application/json", "--data-binary", "@-", "-w", "\n%{http_code}"],
                       input=json.dumps({"query": SQL}).encode(), capture_output=True)
    body, _, code = p.stdout.decode().rpartition("\n")
    if code != "201" and code != "200":
        raise RuntimeError(body[:600] or "curl failed")
    return json.loads(body) if body else []

def migrations():
    out = []
    for f in os.listdir(os.path.join(root, "supabase", "migrations")):
        m = re.match(r"^(\d+)_.*\.sql$", f)   # same rule as the Supabase CLI: <digits>_name.sql
        if m: out.append((int(m.group(1)), f))
    return sorted(out)

# Migration 00093's built-in self-test needs one existing profile per portal, so on a completely empty database
# it would abort. It is already applied to production and must not be edited, so the empty-database run seeds a
# throwaway profile around it (removed straight after). Later migrations must make their self-tests tolerate empty data.
PRE = {"00093": "insert into public.profiles(full_name, role) values ('ZQA seed','worker'); insert into cooker.profiles(full_name, role) values ('ZQA seed','worker');"}
POST = {"00093": "delete from public.profiles where full_name='ZQA seed'; delete from cooker.profiles where full_name='ZQA seed';"}

if __name__ == "__main__":
    args = sys.argv[1:]
    lo = int(args[args.index("--from") + 1]) if "--from" in args else 0
    hi = int(args[args.index("--through") + 1]) if "--through" in args else 10**20
    query("create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, name text, statements text[])")
    done = {r["version"] for r in query("select version from supabase_migrations.schema_migrations")}
    for num, f in migrations():
        ver = f.split("_")[0]
        if num < lo or num > hi or ver in done: continue
        sql = open(os.path.join(root, "supabase", "migrations", f)).read()
        try:
            if ver in PRE: query(PRE[ver])
            query(sql)
            if ver in POST: query(POST[ver])
            query("insert into supabase_migrations.schema_migrations(version,name) values ('%s','%s')" % (ver, f[len(ver)+1:-4].replace("'", "")))
            print("applied", f, flush=True)
        except RuntimeError as e:
            print("FAILED", f, "->", str(e)[:500]); sys.exit(1)
    print("done")
