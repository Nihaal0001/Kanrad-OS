"""Staging-only checks for migration 00109. Creates and removes isolated ZQA fixtures."""
import sys
import uuid
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *

TAG = "ZQA item price 00109"
SUFFIX = uuid.uuid4().hex[:8]
C = Checker()
admin = login(ENV["QA_ADMIN_EMAIL"])
worker = login(ENV["QA_WORKER_EMAIL"])

def member(method, schema, table, token, body=None, qs=""):
    return http(method, f"/rest/v1/{table}{qs}", ANON, body, token=token,
                profile=schema, prefer="return=representation")

try:
    for schema in ("public", "cooker"):
        sku = f"ZQA-PRICE-{schema[0]}-{SUFFIX}"
        status, material = svc("POST", schema, "materials", {
            "sku": sku, "name": TAG, "unit": "pcs", "cost_per_unit": 17,
            "notes": TAG,
        })
        assert status in (200, 201), material
        material_id = material[0]["id"]

        for label, token in (("admin other than Karthik", admin), ("worker", worker)):
            status, _ = member("POST", schema, "materials", token, {
                "sku": sku + "-" + label[:1], "name": TAG, "unit": "pcs",
            })
            C.check(f"{schema}: {label} cannot insert material", status >= 400, status)

        status, updated = member("PATCH", schema, "materials", admin,
            {"item_price": 42.25}, f"?id=eq.{material_id}")
        C.check(f"{schema}: admin can set price and audit fields", status == 200
            and len(updated) == 1 and float(updated[0]["item_price"]) == 42.25
            and updated[0]["item_price_updated_by"] is not None
            and updated[0]["item_price_updated_at"] is not None
            and float(updated[0]["cost_per_unit"]) == 17, (status, updated))

        status, _ = member("PATCH", schema, "materials", worker,
            {"item_price": 45}, f"?id=eq.{material_id}")
        C.check(f"{schema}: worker cannot change price", status >= 400, status)

        status, _ = member("PATCH", schema, "materials", admin,
            {"item_price_updated_by": str(uuid.uuid4())}, f"?id=eq.{material_id}")
        C.check(f"{schema}: audit identity cannot be spoofed", status >= 400, status)

        for date, price, po_status in (("2026-12-01", 10, "sent"),
                                       ("2026-12-10", 20, "sent"),
                                       ("2026-12-12", 30, "cancelled")):
            status, order = svc("POST", schema, "purchase_orders", {
                "po_number": f"ZQA-PRICE-{schema[0]}-{SUFFIX}-{date[-2:]}",
                "supplier_name": TAG, "order_date": date,
                "status": po_status, "notes": TAG,
            })
            assert status in (200, 201), order
            status, line = svc("POST", schema, "purchase_order_items", {
                "purchase_order_id": order[0]["id"], "material_id": material_id,
                "quantity_ordered": 1, "unit_price": price,
            })
            assert status in (200, 201), line

        status, latest = http("POST", "/rest/v1/rpc/last_po_material_price", SERVICE,
            {"p_material_id": material_id}, profile=schema)
        C.check(f"{schema}: latest non-cancelled PO by order date", status == 200
            and latest[0]["order_date"] == "2026-12-10"
            and float(latest[0]["unit_price"]) == 20, (status, latest))

        status, _ = rpc(schema, "last_po_material_price", {"p_material_id": material_id}, admin)
        C.check(f"{schema}: direct user cannot invoke privileged lookup", status >= 400, status)
finally:
    for schema in ("public", "cooker"):
        sql(f"DELETE FROM {schema}.purchase_order_items WHERE purchase_order_id IN "
            f"(SELECT id FROM {schema}.purchase_orders WHERE notes = '{TAG}'); "
            f"DELETE FROM {schema}.purchase_orders WHERE notes = '{TAG}'; "
            f"DELETE FROM {schema}.materials WHERE notes = '{TAG}' "
            f"OR sku LIKE 'ZQA-PRICE-{schema[0]}-{SUFFIX}%';")

C.finish()
