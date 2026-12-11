"""Baseline: how long the CURRENT save takes on staging (same DB calls as the server action, from this machine) + round trips."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from production_lib import *
import statistics
cleanup()
ts = []
for S in ("public",):
    for r in range(5):
        f = fixture(S); calls["n"] = 0; t = time.time()
        res = legacy_log(f, "2026-12-11", 10); dt = time.time() - t
        assert res.get("success"), res
        ts.append(dt); print(f"run {r+1}: {dt*1000:.0f} ms, {calls['n']} DB round trips (3 materials)")
print(f"median {statistics.median(ts)*1000:.0f} ms")
t=time.time(); svc("GET","public","orders",qs="?select=id&limit=1"); print(f"single round trip from this machine: {(time.time()-t)*1000:.0f} ms")
cleanup()
