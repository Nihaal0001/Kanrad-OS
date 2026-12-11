"""Shared fixtures + an executable copy of the CURRENT logDailyProduction sequence (src/actions/production.ts) for staging comparisons."""
import sys, time; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from concurrent.futures import ThreadPoolExecutor
from lib import *

TAG = "ZQA production test"
calls = {"n": 0}

def call(method, schema, table, body=None, qs=""):
    calls["n"] += 1
    if method == "POST" and "on_conflict" in qs:   # PostgREST upsert needs merge-duplicates
        return http(method, f"/rest/v1/{table}{qs}", SERVICE, body, profile=schema, prefer="resolution=merge-duplicates,return=representation")
    return svc(method, schema, table, body, qs)

def cleanup():
    for S in ("public", "cooker"):
        sql(f"""delete from {S}.stock_transactions where material_id in (select id from {S}.materials where notes = '{TAG}');
          delete from {S}.stock_batches where material_id in (select id from {S}.materials where notes = '{TAG}');
          delete from {S}.warehouse_items where order_id in (select id from {S}.orders where notes = '{TAG}');
          delete from {S}.production_daily_logs where order_id in (select id from {S}.orders where notes = '{TAG}');
          delete from {S}.order_costings where order_id in (select id from {S}.orders where notes = '{TAG}');
          delete from {S}.orders where notes = '{TAG}';
          delete from {S}.bom_items where bom_id in (select id from {S}.bom_headers where notes = '{TAG}');
          delete from {S}.bom_headers where notes = '{TAG}';
          delete from {S}.materials where notes = '{TAG}';""")

_n = [0]
def fixture(S, total_qty=100, stocks=((50, 10), (50, 12)), per_piece=(2, 0.5, 1), wastage=(0, 10, 0), costing=True):
    """One order + active BOM of len(per_piece) materials, each with FIFO batches `stocks` (qty, unit_cost)."""
    _n[0] += 1; k = f"{S[0]}{int(time.time()) % 100000}{_n[0]}"
    mats = []
    for j, pp in enumerate(per_piece):
        s, d = svc("POST", S, "materials", {"sku": f"ZQA-P-{k}-{j}", "name": f"ZQA Prod Mat {k}-{j}", "unit": "kg", "current_stock": 0, "cost_per_unit": 11, "notes": TAG}); assert s in (200, 201), d
        m = d[0]["id"]; mats.append(m)
        for q, c in stocks:
            s, d = svc("POST", S, "stock_batches", {"material_id": m, "quantity_remaining": q, "unit_cost": c}); assert s in (200, 201), d
            time.sleep(0.02)  # distinct received_at
        svc("PATCH", S, "materials", {"current_stock": sum(q for q, _ in stocks)}, f"?id=eq.{m}")
    s, h = svc("POST", S, "bom_headers", {"product_sku": f"ZQA-SKU-{k}", "product_name": f"ZQA Product {k}", "is_active": True, "notes": TAG}); assert s in (200, 201), h
    for m, pp, w in zip(mats, per_piece, wastage):
        s, d = svc("POST", S, "bom_items", {"bom_id": h[0]["id"], "material_id": m, "qty_required": pp, "unit": "kg", "wastage_pct": w}); assert s in (200, 201), d
    s, o = svc("POST", S, "orders", {"order_number": f"ZQA-ORD-{k}", "style_name": "ZQA", "deadline": "2027-01-31", "status": "confirmed", "total_quantity": total_qty, "product_variant": f"ZQA Product {k}", "notes": TAG}); assert s in (200, 201), o
    if costing: svc("POST", S, "order_costings", {"order_id": o[0]["id"]})
    return {"S": S, "order": o[0]["id"], "order_number": f"ZQA-ORD-{k}", "mats": mats, "bom_id": h[0]["id"], "sku": f"ZQA-SKU-{k}", "product": f"ZQA Product {k}",
            "per_piece": [pp * (1 + w / 100) for pp, w in zip(per_piece, wastage)]}

def legacy_log(f, date, produced, rejected=0):
    """Same reads/writes, in the same order, as the current server action. Returns {'error'} or {'success'}."""
    S = f["S"]; O = f["order"]
    if not call("GET", S, "order_costings", qs=f"?order_id=eq.{O}&select=id")[1]: return {"error": "costing"}
    ex = call("GET", S, "production_daily_logs", qs=f"?order_id=eq.{O}&log_date=eq.{date}&select=quantity_produced")[1]
    delta = produced - (ex[0]["quantity_produced"] if ex else 0)
    order = call("GET", S, "orders", qs=f"?id=eq.{O}&select=order_number,total_quantity,status,product_variant")[1][0]
    bom = call("GET", S, "bom_headers", qs=f"?product_name=eq.{order['product_variant'].replace(' ', '%20')}&is_active=eq.true&select=id,product_sku")[1][0]
    items = call("GET", S, "bom_items", qs=f"?bom_id=eq.{bom['id']}&select=qty_required,unit,wastage_pct,material:materials(id,name,current_stock,unit)")[1]
    if delta > 0:
        short = [i for i in items if i["qty_required"] * (1 + (i["wastage_pct"] or 0) / 100) * delta > float(i["material"]["current_stock"])]
        if short: return {"error": "Not enough material in stock"}
    r = call("POST", S, "production_daily_logs", {"order_id": O, "log_date": date, "quantity_produced": produced, "quantity_rejected": rejected}, "?on_conflict=order_id,log_date")
    # (the app's logAudit is one more insert; counted below)
    calls["n"] += 1
    logs = call("GET", S, "production_daily_logs", qs=f"?order_id=eq.{O}&select=quantity_produced")[1]
    total = sum(l["quantity_produced"] for l in logs)
    def consume(i):
        m = i["material"]; need = round(i["qty_required"] * (1 + (i["wastage_pct"] or 0) / 100) * delta * 10000) / 10000
        if need <= 0: return
        call("POST", S, "stock_transactions", {"material_id": m["id"], "type": "production_out", "quantity": -need, "reference_type": "order", "reference_id": O, "notes": "legacy"})
        rem = need
        for b in call("GET", S, "stock_batches", qs=f"?material_id=eq.{m['id']}&quantity_remaining=gt.0&order=received_at.asc&select=id,quantity_remaining")[1]:
            if rem <= 0: break
            c = min(rem, float(b["quantity_remaining"])); call("PATCH", S, "stock_batches", {"quantity_remaining": float(b["quantity_remaining"]) - c}, f"?id=eq.{b['id']}"); rem -= c
    def give_back(i):
        m = i["material"]; back = round(i["qty_required"] * (1 + (i["wastage_pct"] or 0) / 100) * -delta * 10000) / 10000
        if back <= 0: return
        call("POST", S, "stock_transactions", {"material_id": m["id"], "type": "return", "quantity": back, "reference_type": "order", "reference_id": O, "notes": "legacy return"})
        cost = call("GET", S, "materials", qs=f"?id=eq.{m['id']}&select=cost_per_unit")[1][0]["cost_per_unit"]
        call("POST", S, "stock_batches", {"material_id": m["id"], "quantity_remaining": back, "unit_cost": cost})
    if delta != 0:
        with ThreadPoolExecutor(8) as ex_: list(ex_.map(consume if delta > 0 else give_back, items))
    call("POST", S, "warehouse_items", {"order_id": O, "item_name": order["product_variant"], "sku": bom["product_sku"], "quantity": total, "unit": "pcs"}, "?on_conflict=order_id")
    if order["status"] in ("confirmed", "in_production", "completed"):
        nxt = "completed" if order["total_quantity"] > 0 and total >= order["total_quantity"] else "in_production"
        if nxt != order["status"]: call("PATCH", S, "orders", {"status": nxt}, f"?id=eq.{O}"); calls["n"] += 1
    return {"success": True}

def state(f):
    """Everything the feature changes, in a comparable shape."""
    S = f["S"]; out = {}
    for j, m in enumerate(f["mats"]):
        mat = svc("GET", S, "materials", qs=f"?id=eq.{m}&select=current_stock,cost_per_unit")[1][0]
        b = svc("GET", S, "stock_batches", qs=f"?material_id=eq.{m}&order=received_at.asc,created_at.asc&select=quantity_remaining,unit_cost")[1]
        tx = svc("GET", S, "stock_transactions", qs=f"?material_id=eq.{m}&select=type,quantity")[1]
        out[j] = {"stock": float(mat["current_stock"]), "cost": float(mat["cost_per_unit"]),
                  "batches": sorted((round(float(x["quantity_remaining"]), 4), float(x["unit_cost"])) for x in b),
                  "tx": sorted((t["type"], round(float(t["quantity"]), 4)) for t in tx)}
    o = svc("GET", S, "orders", qs=f"?id=eq.{f['order']}&select=status")[1][0]["status"]
    logs = sorted((l["log_date"], l["quantity_produced"], l["quantity_rejected"]) for l in svc("GET", S, "production_daily_logs", qs=f"?order_id=eq.{f['order']}&select=log_date,quantity_produced,quantity_rejected")[1])
    wh = svc("GET", S, "warehouse_items", qs=f"?order_id=eq.{f['order']}&select=quantity,sku,item_name")[1]
    out["order"] = o; out["logs"] = logs; out["wh"] = [(float(w["quantity"]), w["sku"] == f["sku"], w["item_name"] == f["product"]) for w in wh]
    return out
