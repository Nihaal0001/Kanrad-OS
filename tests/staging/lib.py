"""Helpers for STAGING-only database workflow tests. Refuses the production project. Never prints secrets."""
import json, os, re, sys, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PROD_REF = "bdskmkfubdmmzvntzzgu"
STAGING_REF = "ntdalkznmbslsckaqzvr"

def load_env():
    env = {}
    for l in open(os.path.join(ROOT, ".env.staging")):
        m = re.match(r"([A-Z_]+)=(.*)$", l.strip())
        if m: env[m[1]] = m[2].strip('"')
    assert STAGING_REF in env["NEXT_PUBLIC_SUPABASE_URL"] and PROD_REF not in env["NEXT_PUBLIC_SUPABASE_URL"], "not the staging project"
    return env

ENV = load_env()
URL = ENV["NEXT_PUBLIC_SUPABASE_URL"]; ANON = ENV["NEXT_PUBLIC_SUPABASE_ANON_KEY"]; SERVICE = ENV["SUPABASE_SERVICE_ROLE_KEY"]

def http(method, path, key, body=None, token=None, profile=None, prefer=None):
    h = {"apikey": key, "Authorization": "Bearer " + (token or key), "Content-Type": "application/json"}
    if profile: h["Content-Profile"] = profile; h["Accept-Profile"] = profile
    if prefer: h["Prefer"] = prefer
    r = urllib.request.Request(URL + path, data=json.dumps(body).encode() if body is not None else None, headers=h, method=method)
    try:
        with urllib.request.urlopen(r) as resp:
            t = resp.read().decode(); return resp.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t

def svc(method, schema, table, body=None, qs=""):
    return http(method, f"/rest/v1/{table}{qs}", SERVICE, body, profile=schema, prefer="return=representation")

def login(email):
    s, d = http("POST", "/auth/v1/token?grant_type=password", ANON, {"email": email, "password": ENV["QA_PASSWORD"]})
    assert s == 200, f"login failed for {email}"
    return d["access_token"]

def rpc(schema, fn, args, token):
    return http("POST", f"/rest/v1/rpc/{fn}", ANON, args, token=token, profile=schema)

class Checker:
    def __init__(self): self.ok = True; self.n = 0
    def check(self, name, cond, detail=""):
        self.n += 1
        print(("   ok   " if cond else "   FAIL ") + name + ("" if cond else f"  [{detail}]"))
        if not cond: self.ok = False
    def finish(self):
        print("PASS" if self.ok else "FAIL", f"({self.n} checks)"); sys.exit(0 if self.ok else 1)

def sql(query):
    """Staging-only SQL through the Management API (for cleanup that triggers forbid). Uses curl: urllib stalls here."""
    import subprocess, base64
    TOK = base64.b64decode(subprocess.check_output(["security", "find-generic-password", "-s", "Supabase CLI", "-a", "supabase", "-w"]).decode().strip().replace("go-keyring-base64:", "")).decode()
    URL = f"https://api.supabase.com/v1/projects/{STAGING_REF}/database/query"
    p = subprocess.run(["curl", "-s", "-m", "300", "-X", "POST", URL, "-H", "Authorization: Bearer " + TOK, "-H", "Content-Type: application/json", "--data-binary", "@-", "-w", "\n%{http_code}"],
                       input=json.dumps({"query": query}).encode(), capture_output=True)
    body, _, code = p.stdout.decode().rpartition("\n")
    if code != "201" and code != "200":
        raise RuntimeError(body[:600] or "curl failed")
    return json.loads(body) if body else []
