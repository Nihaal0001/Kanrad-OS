"""Extra ZQA-SEED fixtures on STAGING for browser checks of findings 4 (production save), 5 (material deactivation), 20 (payable reversal).
Both portals. Idempotent. Remove with --wipe. Staging only (lib.py refuses anything else)."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *
T = "ZQA-SEED"; F = f"{T}-F"

def wipe(S):
    sql(f"""begin; alter table {S}.purchase_invoices disable trigger guard_purchase_invoice_reversal;
      delete from {S}.journal_entry_lines where journal_entry_id in (select id from {S}.journal_entries where reference_id in (select id from {S}.purchase_invoices where notes like '{F}%'));
      delete from {S}.journal_entries where reference_id in (select id from {S}.purchase_invoices where notes like '{F}%');
      delete from {S}.purchase_payments where purchase_invoice_id in (select id from {S}.purchase_invoices where notes like '{F}%');
      delete from {S}.purchase_invoices where notes like '{F}%';
      delete from {S}.purchase_order_receipts where purchase_order_item_id in (select id from {S}.purchase_order_items where purchase_order_id in (select id from {S}.purchase_orders where notes like '{F}%'));
      delete from {S}.purchase_order_items where purchase_order_id in (select id from {S}.purchase_orders where notes like '{F}%');
      delete from {S}.purchase_orders where notes like '{F}%';
      alter table {S}.purchase_invoices enable trigger guard_purchase_invoice_reversal;
      delete from {S}.stock_transactions where material_id in (select id from {S}.materials where sku like '{F}%');
      delete from {S}.stock_batches where material_id in (select id from {S}.materials where sku like '{F}%');
      delete from {S}.warehouse_items where order_id in (select id from {S}.orders where style_name like '{F}%');
      delete from {S}.production_daily_logs where order_id in (select id from {S}.orders where style_name like '{F}%');
      delete from {S}.order_costings where order_id in (select id from {S}.orders where style_name like '{F}%');
      delete from {S}.orders where style_name like '{F}%';
      delete from {S}.bom_items where bom_id in (select id from {S}.bom_headers where product_sku like '{F}%');
      delete from {S}.bom_headers where product_sku like '{F}%';
      delete from {S}.materials where sku like '{F}%'; commit;""")

def one(S, table, body):
    s, d = svc("POST", S, table, body); assert s in (200, 201), (S, table, d); return d[0]

if "--wipe" in sys.argv:
    wipe("public"); wipe("cooker"); print("wiped"); sys.exit(0)
for S in ("public", "cooker"):
    wipe(S)
    # ---- finding 5: materials in each situation
    free = one(S, "materials", {"sku": f"{F}-FREE", "name": f"{F} Unused material", "unit": "kg", "current_stock": 0, "cost_per_unit": 10})
    stk = one(S, "materials", {"sku": f"{F}-STOCK", "name": f"{F} Material with stock", "unit": "kg", "current_stock": 40, "cost_per_unit": 25})
    po_m = one(S, "materials", {"sku": f"{F}-OPENPO", "name": f"{F} Material on open PO", "unit": "kg", "current_stock": 0, "cost_per_unit": 10})
    bom_m = one(S, "materials", {"sku": f"{F}-INBOM", "name": f"{F} Material in active BOM", "unit": "kg", "current_stock": 0, "cost_per_unit": 10})
    po = one(S, "purchase_orders", {"po_number": f"{F}-PO-OPEN-{S}", "supplier_name": f"{T} Supplier", "status": "sent", "notes": f"{F} open PO"})
    one(S, "purchase_order_items", {"purchase_order_id": po["id"], "material_id": po_m["id"], "quantity_ordered": 10, "quantity_received": 0})
    h = one(S, "bom_headers", {"product_sku": f"{F}-BOM", "product_name": f"{F} BOM product", "is_active": True})
    one(S, "bom_items", {"bom_id": h["id"], "material_id": bom_m["id"], "qty_required": 1, "unit": "kg"})
    # ---- finding 20: purchase bills
    def bill(label, status, po_id=None, paid=0):
        b = one(S, "purchase_invoices", {"supplier_name": f"{T} Supplier", "invoice_number": f"{F}-{label}-{S[0]}", "subtotal": 1000, "tax_rate": 18, "status": "draft",
                                          "invoice_date": "2026-12-11", "notes": f"{F} {label}", **({"purchase_order_id": po_id} if po_id else {})})
        if status != "draft": svc("PATCH", S, "purchase_invoices", {"status": status}, f"?id=eq.{b['id']}")
        if paid: one(S, "purchase_payments", {"purchase_invoice_id": b["id"], "amount": paid, "method": "bank_transfer", "payment_date": "2026-12-11"})
        return b["id"]
    bill("PB1-received-no-stock", "received")
    rpo = one(S, "purchase_orders", {"po_number": f"{F}-PO-RCVD-{S}", "supplier_name": f"{T} Supplier", "status": "received", "notes": f"{F} received PO"})
    ri = one(S, "purchase_order_items", {"purchase_order_id": rpo["id"], "material_id": stk["id"], "quantity_ordered": 40, "quantity_received": 40, "receipt_completed": True})
    one(S, "purchase_order_receipts", {"purchase_order_item_id": ri["id"], "quantity": 40, "bill_no": f"{F}-PB2"})
    bill("PB2-received-added-stock", "received", rpo["id"])
    bill("PB3-has-payment", "received", paid=300)
    bill("PB4-draft", "draft")
    # ---- finding 4: an order ready for production logging (costing done, active BOM, FIFO batches)
    mats = []
    for j, (qty, cost) in enumerate(((100, 10), (100, 12))):
        m = one(S, "materials", {"sku": f"{F}-PROD{j}", "name": f"{F} Production material {j+1}", "unit": "kg", "current_stock": qty * 2, "cost_per_unit": 11})
        one(S, "stock_batches", {"material_id": m["id"], "quantity_remaining": qty, "unit_cost": 10}); one(S, "stock_batches", {"material_id": m["id"], "quantity_remaining": qty, "unit_cost": 12})
        mats.append(m["id"])
    pb = one(S, "bom_headers", {"product_sku": f"{F}-PRODBOM", "product_name": f"{F} Production product", "is_active": True})
    one(S, "bom_items", {"bom_id": pb["id"], "material_id": mats[0], "qty_required": 2, "unit": "kg"}); one(S, "bom_items", {"bom_id": pb["id"], "material_id": mats[1], "qty_required": 0.5, "unit": "kg", "wastage_pct": 10})
    o = one(S, "orders", {"order_number": "", "style_name": f"{F} Production order", "deadline": "2027-01-31", "status": "confirmed", "total_quantity": 60, "product_variant": f"{F} Production product"})
    one(S, "order_costings", {"order_id": o["id"]})
    print(S, "seeded features fixtures")
print("ok — remove with: python3 tests/staging/seed_zqa_features.py --wipe")
