"""log_production_atomic vs the CURRENT logic: identical inventory, FIFO batches, ledger, order status. STAGING, both portals."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from production_lib import *
from concurrent.futures import ThreadPoolExecutor

cleanup()
C = Checker()
admin = login(ENV["QA_ADMIN_EMAIL"]); worker = login(ENV["QA_WORKER_EMAIL"])

def new_log(f, date, produced, rejected=0, notes="", token=admin):
    lines = [{"material_id": m, "per_piece": pp} for m, pp in zip(f["mats"], f["per_piece"])]
    s, d = rpc(f["S"], "log_production_atomic", {"p_order_id": f["order"], "p_log_date": date, "p_produced": produced, "p_rejected": rejected,
                "p_notes": notes, "p_lines": lines, "p_product_sku": f["sku"]}, token)
    return s, d

def same(a, b):
    """compare two fixture states (different ids / skus, same shape)"""
    return a == b

for S in ("public", "cooker"):
    print(f"===== portal {S}")
    A = fixture(S, total_qty=60, stocks=((80, 10), (80, 12))); B = fixture(S, total_qty=60, stocks=((80, 10), (80, 12)))
    steps = [("2026-12-10", 10, "day 1: 10 pcs"), ("2026-12-11", 30, "day 2: 30 pcs (crosses into the second FIFO batch)"),
             ("2026-12-10", 4, "edit day 1 down to 4 (material goes back)"), ("2026-12-11", 30, "re-submit day 2 unchanged (no extra consumption)"),
             ("2026-12-12", 26, "day 3: reaches the order total, status completes")]
    for date, q, label in steps:
        la = legacy_log(A, date, q); s, d = new_log(B, date, q)
        C.check(f"{label}: both succeed", la.get("success") and s == 200 and d.get("ok"), (la, s, d))
        C.check(f"{label}: stock, batches, ledger, order, warehouse identical", same(state(A), state(B)), (state(A), state(B)))
    sa, sb = state(A), state(B)
    C.check("final status completed in both", sa["order"] == sb["order"] == "completed", (sa["order"], sb["order"]))
    C.check("costing untouched (cost_per_unit unchanged)", all(sa[j]["cost"] == sb[j]["cost"] == 11.0 for j in range(3)))
    C.check("FIFO: oldest batch (cost 10) drained first in both", sb[0]["batches"][0] == (0.0, 10.0) and sa[0]["batches"][0] == (0.0, 10.0), (sa[0], sb[0]))

    # shortage: same refusal, nothing written
    A = fixture(S, total_qty=500, stocks=((5, 10),)); B = fixture(S, total_qty=500, stocks=((5, 10),))
    la = legacy_log(A, "2026-12-11", 100); s, d = new_log(B, "2026-12-11", 100)
    C.check("shortage refused by both", "error" in la and s >= 400 and "Not enough material" in json.dumps(d), (la, s, d))
    C.check("shortage names the material and amounts", "need 200" in json.dumps(d) and "have 5" in json.dumps(d), d)
    C.check("shortage wrote nothing (log, stock, batches, ledger)", state(B)[0]["stock"] == 5.0 and state(B)["logs"] == [] and state(B)[0]["tx"] == [], state(B))

    # costing gate
    N = fixture(S, costing=False); s, d = new_log(N, "2026-12-11", 1)
    C.check("no costing: refused", s >= 400 and "costing" in json.dumps(d), d)
    C.check("no costing: nothing written", state(N)["logs"] == [], state(N))

    # concurrency: stock allows exactly one of two simultaneous 30-piece logs (needs 60 of 100, 2/pc → 2 logs = 120)
    P = fixture(S, total_qty=500, stocks=((50, 10), (50, 12)))
    with ThreadPoolExecutor(2) as ex:
        r = list(ex.map(lambda d_: new_log(P, d_, 30), ["2026-12-11", "2026-12-12"]))
    ok = [x for x in r if x[0] == 200]; bad = [x for x in r if x[0] >= 400]
    C.check("two parallel logs that cannot both fit: exactly one wins", len(ok) == 1 and len(bad) == 1 and "Not enough material" in json.dumps(bad[0][1]), r)
    sp = state(P); C.check("stock never negative after the race", all(sp[j]["stock"] >= 0 for j in range(3)), sp)
    C.check("stock == batches total == ledger for every material", all(abs(sp[j]["stock"] - sum(q for q, _ in sp[j]["batches"])) < 1e-6 and abs(sp[j]["stock"] - (100 + sum(q for _, q in sp[j]["tx"]))) < 1e-6 for j in range(3)), sp)

    # same-day double submit
    D = fixture(S); a = new_log(D, "2026-12-11", 10); b = new_log(D, "2026-12-11", 10)
    C.check("identical re-submit consumes nothing more", a[0] == 200 and b[0] == 200 and b[1]["delta"] == 0 and state(D)[0]["stock"] == 80.0, (a, b, state(D)[0]))

    # negative / anon
    s, d = new_log(D, "2026-12-11", -1); C.check("negative quantity refused", s >= 400, d)
    s, d = new_log(D, "2026-12-11", 5, token=ANON); C.check("anonymous refused", s >= 400, (s, d))

x = fixture("public"); s, d = rpc("cooker", "log_production_atomic", {"p_order_id": x["order"], "p_log_date": "2026-12-11", "p_produced": 1, "p_rejected": 0, "p_notes": "", "p_lines": [], "p_product_sku": "x"}, admin)
C.check("a Houseware order id is not found from Cookers", s >= 400 and "not found" in json.dumps(d), d)
cleanup()
C.finish()
