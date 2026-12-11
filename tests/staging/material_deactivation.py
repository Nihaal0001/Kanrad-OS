"""Material deactivation rules on STAGING, both portals, through real logins. ZQA fixtures, cleaned up afterwards."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *
TAG = "ZQA deactivation test"

def cleanup():
    for S in ("public", "cooker"):
        sql(f"""delete from {S}.bom_items where bom_id in (select id from {S}.bom_headers where notes = '{TAG}');
          delete from {S}.bom_headers where notes = '{TAG}';
          delete from {S}.purchase_order_items where purchase_order_id in (select id from {S}.purchase_orders where notes = '{TAG}');
          delete from {S}.purchase_orders where notes = '{TAG}';
          delete from {S}.materials where notes = '{TAG}';""")
cleanup()
C = Checker()
admin = login(ENV["QA_ADMIN_EMAIL"]); worker = login(ENV["QA_WORKER_EMAIL"]); manager = login(ENV["QA_MANAGER_EMAIL"])
n = [0]
def mat(S, stock=0):
    n[0] += 1
    s, d = svc("POST", S, "materials", {"sku": f"ZQA-DEACT-{S[:1]}{n[0]}", "name": f"ZQA Deact {n[0]}", "unit": "kg", "current_stock": stock, "cost_per_unit": 100, "notes": TAG, "is_active": True})
    assert s in (200, 201), d
    return d[0]["id"]
def m(S, i): return svc("GET", S, "materials", qs=f"?id=eq.{i}&select=*")[1][0]

for S in ("public", "cooker"):
    print(f"===== portal {S}")
    a = mat(S, stock=25)
    s, d = rpc(S, "material_deactivation_check", {"p_material_id": a}, admin)
    C.check("check reports stock on hand (warning) and no blockers", s == 200 and d["open_pos"] == [] and d["active_boms"] == [] and float(d["stock_on_hand"]) == 25 and float(d["stock_value"]) == 2500, d)
    s, d = rpc(S, "deactivate_material", {"p_material_id": a, "p_reason": "discontinued item"}, worker)
    C.check("worker cannot deactivate", s >= 400 and "permission" in json.dumps(d), d)
    s, d = rpc(S, "deactivate_material", {"p_material_id": a, "p_reason": " x "}, admin)
    C.check("reason required", s >= 400 and "reason" in json.dumps(d), d)
    s, d = rpc(S, "deactivate_material", {"p_material_id": a, "p_reason": "discontinued item"}, manager)
    C.check("inventory-permission role (inventory_manager) can deactivate; stock on hand does not block", s == 200 and d["stock_on_hand"] == 25, d)
    r = m(S, a)
    C.check("deactivated with who/when/why recorded; stock figures untouched", r["is_active"] is False and r["deactivation_reason"] == "discontinued item" and r["deactivated_by"] and r["deactivated_at"] and float(r["current_stock"]) == 25)
    s, d = rpc(S, "deactivate_material", {"p_material_id": a, "p_reason": "again please"}, admin)
    C.check("second deactivation refused", s >= 400 and "already" in json.dumps(d), d)
    s, d = rpc(S, "reactivate_material", {"p_material_id": a, "p_reason": "needed again"}, worker)
    C.check("worker cannot reactivate", s >= 400, d)
    s, d = rpc(S, "reactivate_material", {"p_material_id": a, "p_reason": "needed again"}, admin)
    r = m(S, a)
    C.check("reactivation restores it and clears the deactivation record", s == 200 and r["is_active"] is True and r["deactivation_reason"] is None and r["deactivated_at"] is None, d)

    # open PO blocks
    b = mat(S)
    s, po = svc("POST", S, "purchase_orders", {"po_number": f"ZQA-DPO-{S}", "supplier_name": "ZQA Supplier", "status": "sent", "notes": TAG}); assert s in (200, 201), po
    s, it = svc("POST", S, "purchase_order_items", {"purchase_order_id": po[0]["id"], "material_id": b, "quantity_ordered": 10, "quantity_received": 0}); assert s in (200, 201), it
    s, d = rpc(S, "deactivate_material", {"p_material_id": b, "p_reason": "discontinued item"}, admin)
    C.check("open PO blocks deactivation and names the PO", s >= 400 and f"ZQA-DPO-{S}" in json.dumps(d), d)
    C.check("material still active after the block", m(S, b)["is_active"] is True)
    s, d = svc("PATCH", S, "materials", {"is_active": False}, f"?id=eq.{b}")
    C.check("a plain update cannot bypass the rule either", s >= 400 and f"ZQA-DPO-{S}" in json.dumps(d), (s, d))
    svc("PATCH", S, "purchase_order_items", {"quantity_received": 10, "receipt_completed": True}, f"?id=eq.{it[0]['id']}")
    s, d = rpc(S, "deactivate_material", {"p_material_id": b, "p_reason": "discontinued item"}, admin)
    C.check("allowed once the PO line is fully received", s == 200, d)
    c = mat(S)
    s, po2 = svc("POST", S, "purchase_orders", {"po_number": f"ZQA-DPO2-{S}", "supplier_name": "ZQA Supplier", "status": "cancelled", "notes": TAG})
    svc("POST", S, "purchase_order_items", {"purchase_order_id": po2[0]["id"], "material_id": c, "quantity_ordered": 5})
    s, d = rpc(S, "deactivate_material", {"p_material_id": c, "p_reason": "discontinued item"}, admin)
    C.check("a cancelled PO does not block", s == 200, d)

    # active BOM blocks, names products
    e = mat(S)
    s, h = svc("POST", S, "bom_headers", {"product_sku": f"ZQA-P-{S}", "product_name": f"ZQA Product {S}", "is_active": True, "notes": TAG}); assert s in (200, 201), h
    s, bi = svc("POST", S, "bom_items", {"bom_id": h[0]["id"], "material_id": e, "qty_required": 2, "unit": "kg"}); assert s in (200, 201), bi
    s, d = rpc(S, "deactivate_material", {"p_material_id": e, "p_reason": "discontinued item"}, admin)
    C.check("active BOM blocks deactivation and names the product", s >= 400 and f"ZQA Product {S}" in json.dumps(d), d)
    s, d = rpc(S, "material_deactivation_check", {"p_material_id": e}, admin)
    C.check("check lists the BOM product", d["active_boms"] == [f"ZQA Product {S}"], d)
    svc("PATCH", S, "bom_headers", {"is_active": False}, f"?id=eq.{h[0]['id']}")
    s, d = rpc(S, "deactivate_material", {"p_material_id": e, "p_reason": "discontinued item"}, admin)
    C.check("allowed once the BOM is inactive", s == 200, d)

s, d = rpc("public", "deactivate_material", {"p_material_id": mat("public"), "p_reason": "anonymous try"}, ANON)
C.check("anonymous caller refused", s >= 400, (s, d))
x = mat("public"); s, d = rpc("cooker", "deactivate_material", {"p_material_id": x, "p_reason": "wrong portal try"}, admin)
C.check("a Houseware material id is not found from Cookers", s >= 400 and "not found" in json.dumps(d), d)
cleanup()
C.finish()
