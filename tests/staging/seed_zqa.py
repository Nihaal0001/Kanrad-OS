"""Seed persistent synthetic ZQA fixtures on STAGING for the manual browser checklist (idempotent: wipes ZQA-SEED rows first).
Covers: customer/supplier, products + inventory, taxable and exempt orders, unpaid and paid invoices, payments,
a dispatch that reduced stock, a dispatch that moved no stock, and a later dependency (shipment) that blocks reversal."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *

T = "ZQA-SEED"
def wipe(S):
    sql(f"""begin; alter table {S}.invoices disable trigger guard_invoice_reversal; alter table {S}.dispatch_reversals disable trigger guard_dispatch_reversals;
      delete from {S}.dispatch_reversals where order_id in (select id from {S}.orders where style_name like '{T}%');
      delete from {S}.shipments where shipment_number like '{T}%';
      delete from {S}.journal_entry_lines where journal_entry_id in (select id from {S}.journal_entries where reference_id in (select id from {S}.invoices where customer_name like '{T}%'));
      delete from {S}.journal_entries where reference_id in (select id from {S}.invoices where customer_name like '{T}%');
      delete from {S}.payments where invoice_id in (select id from {S}.invoices where customer_name like '{T}%');
      delete from {S}.invoice_items where invoice_id in (select id from {S}.invoices where customer_name like '{T}%');
      delete from {S}.invoices where customer_name like '{T}%';
      delete from {S}.warehouse_dispatches where item_name like '{T}%'; delete from {S}.warehouse_items where item_name like '{T}%';
      delete from {S}.order_items where order_id in (select id from {S}.orders where style_name like '{T}%'); delete from {S}.orders where style_name like '{T}%';
      delete from {S}.materials where sku like '{T}%'; delete from {S}.customers where name like '{T}%'; delete from {S}.suppliers where name like '{T}%';
      alter table {S}.invoices enable trigger guard_invoice_reversal; alter table {S}.dispatch_reversals enable trigger guard_dispatch_reversals; commit;""")

def one(S, table, body):
    s, d = svc("POST", S, table, body); assert s in (200, 201), (S, table, d); return d[0]

if "--wipe" in sys.argv:
    wipe("public"); wipe("cooker"); print("wiped ZQA-SEED fixtures"); sys.exit(0)
for S in ("public", "cooker"):
    wipe(S)
    cust = one(S, "customers", {"name": f"{T} Customer", "company": f"{T} Traders", "payment_terms": 30})
    one(S, "suppliers", {"name": f"{T} Supplier"})
    m1 = one(S, "materials", {"sku": f"{T}-MAT-1", "name": f"{T} Aluminium sheet", "unit": "kg", "current_stock": 120, "min_stock_level": 20, "cost_per_unit": 250.5})
    one(S, "materials", {"sku": f"{T}-MAT-2", "name": f"{T} Handle", "unit": "pcs", "current_stock": 4, "min_stock_level": 10, "cost_per_unit": 12.25})
    def order(label, rate, status):
        o = one(S, "orders", {"order_number": "", "style_name": f"{T} {label}", "deadline": "2027-01-15", "status": status, "total_quantity": 10, "customer_id": cust["id"], "gst_rate": rate})
        one(S, "order_items", {"order_id": o["id"], "size": "5L", "color": "Silver", "quantity": 10, "unit_price": 425.3, "product_variant": f"{T} {label}", "style_name": f"{T} {label}"})
        return o["id"]
    def invoice(label, order_id, rate, status, bill, paid=0):
        inv = one(S, "invoices", {"invoice_number": "", "customer_id": cust["id"], "customer_name": f"{T} Customer", "subtotal": 4253.0, "tax_rate": rate, "status": "draft",
                                  "issue_date": "2026-12-11", "due_date": "2027-01-10", "order_id": order_id, "bill_no": bill, "notes": f"{T} {label}"})
        svc("PATCH", S, "invoices", {"status": status}, f"?id=eq.{inv['id']}")
        if paid: one(S, "payments", {"invoice_id": inv["id"], "amount": paid, "method": "upi", "payment_date": "2026-12-11"})
        return inv["id"]
    o_tax = order("Taxable order 18%", 18, "confirmed"); order("Exempt order 0%", 0, "confirmed")
    invoice("unpaid taxable", o_tax, 18, "sent", f"{T}-B1")
    o_paid = order("Paid order", 18, "completed"); invoice("paid", o_paid, 18, "sent", f"{T}-B2", paid=5018.54)
    # dispatch that reduced stock + invoice for it
    o_d = order("Dispatched with stock movement", 18, "dispatched")
    wi = one(S, "warehouse_items", {"item_name": f"{T} Finished goods", "sku": f"{T}-FG", "quantity": 6, "unit": "pcs", "location": "Warehouse A", "status": "in_warehouse", "entry_date": "2026-12-01", "order_id": o_d})
    one(S, "warehouse_dispatches", {"warehouse_item_id": wi["id"], "order_id": o_d, "quantity": 4, "bill_no": f"{T}-B3", "item_name": f"{T} Finished goods", "brand": "ZQA"})
    invoice("dispatch invoice", o_d, 18, "sent", f"{T}-B3")
    # dispatch with NO stock movement
    order("Dispatched without stock movement", 18, "dispatched")
    # later dependency that blocks reversal (shipment recorded)
    o_s = order("Dispatched with shipment (blocked)", 18, "dispatched")
    wi2 = one(S, "warehouse_items", {"item_name": f"{T} Shipped goods", "sku": f"{T}-FG2", "quantity": 0, "unit": "pcs", "location": "Warehouse B", "status": "dispatched", "entry_date": "2026-12-01", "order_id": o_s})
    one(S, "warehouse_dispatches", {"warehouse_item_id": wi2["id"], "order_id": o_s, "quantity": 5, "bill_no": f"{T}-B4", "item_name": f"{T} Shipped goods", "brand": "ZQA"})
    one(S, "shipments", {"shipment_number": f"{T}-SH1", "order_id": o_s, "customer_name": f"{T} Customer", "status": "in_transit", "warehouse_item_id": wi2["id"], "bill_no": f"{T}-B4", "quantity": 5})
    print(S, "seeded:", len(svc("GET", S, "orders", qs=f"?style_name=like.{T}*&select=id")[1]), "orders,", len(svc("GET", S, "invoices", qs=f"?customer_name=like.{T}*&select=id")[1]), "invoices")
print("ok — remove with: python3 tests/staging/seed_zqa.py --wipe")
