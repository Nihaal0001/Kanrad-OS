"""Geotagging gate on STAGING only: /api/geo/verify against a running staging app (port 3100)."""
import json, sys, urllib.request, urllib.error
from http.cookiejar import CookieJar
sys.path.insert(0, "tests/staging")
from lib import *

B = "http://localhost:3100"
PIN = {"lat": 12.8154086, "long": 77.6653965, "radius_m": 150}
off = lambda m: PIN["lat"] + m / 111320

def session(email, prefix=""):
    cj = CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    def call(path, body):
        req = urllib.request.Request(B + path, json.dumps(body).encode(), {"Content-Type": "application/json"})
        try:
            r = op.open(req, timeout=60); return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")
    s, _ = call("/api/auth/login", {"email": email, "password": ENV["QA_PASSWORD"]})
    assert s == 200, f"app login failed {email} {s}"
    return call, cj

def cookie_names(cj): return sorted(c.name for c in cj if "geo" in c.name.lower())

C = Checker()
for schema, prefix in (("public", ""), ("cooker", "/cookers")):
    s0, old = svc("GET", schema, "app_settings", qs="?key=eq.office_location&select=value")
    had = bool(old)
    created = [had]
    def setloc(v):
        if created[0]:
            return svc("PATCH", schema, "app_settings", {"value": v}, qs="?key=eq.office_location")
        created[0] = True
        return svc("POST", schema, "app_settings", {"key": "office_location", "value": v})
    try:
        setloc(PIN)
        w, wcj = session(ENV["QA_WORKER_EMAIL"]); a, acj = session(ENV["QA_ADMIN_EMAIL"])
        v = f"{prefix}/api/geo/verify"
        s, d = w(v, {"lat": PIN["lat"], "long": PIN["long"], "accuracy": 10}); C.check(f"{schema}: worker on pin passes", s == 200 and d.get("ok"), f"{s} {d}")
        s, d = w(v, {"lat": off(149), "long": PIN["long"], "accuracy": 10}); C.check(f"{schema}: worker 149 m passes", s == 200, f"{s} {d}")
        s, d = w(v, {"lat": off(200), "long": PIN["long"], "accuracy": 10}); C.check(f"{schema}: worker 200 m refused (outside)", s == 403 and d.get("reason") == "outside", f"{s} {d}")
        s, d = w(v, {"lat": PIN["lat"], "long": PIN["long"], "accuracy": 400}); C.check(f"{schema}: worker weak signal refused", s == 403 and d.get("reason") == "weak_signal", f"{s} {d}")
        s, d = w(v, {}); C.check(f"{schema}: worker with no reading refused", s == 403, f"{s} {d}")
        s, d = w(v, {"probe": True}); C.check(f"{schema}: probe says location needed", d.get("needLocation") is True, f"{s} {d}")
        s, d = a(v, {"lat": off(5000), "long": PIN["long"], "accuracy": 10}); C.check(f"{schema}: admin far away passes", s == 200 and d.get("ok"), f"{s} {d}")
        _, aud = svc("GET", schema, "audit_logs", qs="?entity_type=eq.geo_block&select=id&limit=5")
        C.check(f"{schema}: blocked attempts audited", isinstance(aud, list) and len(aud) >= 1, str(aud)[:100])
        setloc({"lat": 0, "long": 0, "radius_m": 150})
        s, d = w(v, {"lat": off(5000), "long": PIN["long"], "accuracy": 10}); C.check(f"{schema}: gate off at 0,0 -> worker passes", s == 200 and d.get("ok"), f"{s} {d}")
    finally:
        if had: svc("PATCH", schema, "app_settings", old[0], qs="?key=eq.office_location")
        elif schema == "cooker": svc("DELETE", schema, "app_settings", qs="?key=eq.office_location")
        else: svc("PATCH", schema, "app_settings", {"value": {"lat": 0, "long": 0, "radius_m": 50}}, qs="?key=eq.office_location")
C.finish()
