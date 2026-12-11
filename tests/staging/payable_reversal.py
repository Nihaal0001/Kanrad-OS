"""Payable (purchase bill) reversal, Option 1 (accounting only), on STAGING, both portals. ZQA fixtures, cleaned up afterwards."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *

TAG = "ZQA payable reversal test"

def cleanup():
    for S in ("public", "cooker"):
        sql(f"""begin; alter table {S}.purchase_invoices disable trigger guard_purchase_invoice_reversal;
          delete from {S}.journal_entry_lines where journal_entry_id in (select id from {S}.journal_entries where reference_id in (select id from {S}.purchase_invoices where notes = '{TAG}'));
          delete from {S}.journal_entries where reference_id in (select id from {S}.purchase_invoices where notes = '{TAG}');
          delete from {S}.purchase_payments where purchase_invoice_id in (select id from {S}.purchase_invoices where notes = '{TAG}');
          delete from {S}.purchase_invoices where notes = '{TAG}';
          delete from {S}.purchase_order_receipts where purchase_order_item_id in (select id from {S}.purchase_order_items where purchase_order_id in (select id from {S}.purchase_orders where notes = '{TAG}'));
          delete from {S}.purchase_order_items where purchase_order_id in (select id from {S}.purchase_orders where notes = '{TAG}');
          delete from {S}.purchase_orders where notes = '{TAG}';
          alter table {S}.purchase_invoices enable trigger guard_purchase_invoice_reversal; commit;""")

cleanup()
C = Checker()
admin = login(ENV["QA_ADMIN_EMAIL"]); worker = login(ENV["QA_WORKER_EMAIL"]); manager = login(ENV["QA_MANAGER_EMAIL"])

def bill(S, status="received", paid=0, po=None):
    body = {"supplier_name": "ZQA Supplier", "invoice_number": f"ZQA-B-{abs(hash((S, status, paid, po))) % 100000}", "subtotal": 1000, "tax_rate": 18,
            "status": "draft", "invoice_date": "2026-12-11", "notes": TAG}
    if po: body["purchase_order_id"] = po
    s, d = svc("POST", S, "purchase_invoices", body); assert s in (200, 201), d
    i = d[0]["id"]
    if status != "draft": 
        s, d2 = svc("PATCH", S, "purchase_invoices", {"status": status}, f"?id=eq.{i}"); assert s in (200, 204), d2
    if paid:
        s, d3 = svc("POST", S, "purchase_payments", {"purchase_invoice_id": i, "amount": paid, "method": "bank_transfer", "payment_date": "2026-12-11"}); assert s in (200, 201), d3
    return i

def row(S, i): return svc("GET", S, "purchase_invoices", qs=f"?id=eq.{i}&select=*")[1][0]
def stock(S):
    return (svc("GET", S, "stock_batches", qs="?select=quantity_remaining")[1], svc("GET", S, "materials", qs="?select=id,current_stock")[1])

for S in ("public", "cooker"):
    print(f"===== portal {S}")
    i = bill(S)
    C.check("fixture: received bill has its journal entry", len(svc("GET", S, "journal_entries", qs=f"?reference_id=eq.{i}&select=id")[1]) == 1)
    before = stock(S)
    s, d = rpc(S, "reverse_purchase_invoice", {"p_bill_id": i, "p_reason": "supplier billed twice"}, worker)
    C.check("worker cannot reverse", s >= 400 and "permission" in json.dumps(d), d)
    s, d = rpc(S, "reverse_purchase_invoice", {"p_bill_id": i, "p_reason": "supplier billed twice"}, manager)
    C.check("manager without the permission cannot reverse", s >= 400 and "permission" in json.dumps(d), d)
    s, d = rpc(S, "reverse_purchase_invoice", {"p_bill_id": i, "p_reason": " no "}, admin)
    C.check("short reason refused", s >= 400 and "reason" in json.dumps(d), d)
    s, d = svc("PATCH", S, "purchase_invoices", {"status": "cancelled"}, f"?id=eq.{i}")
    C.check("posted bill cannot be cancelled by a plain update", s >= 400, (s, d))
    svc("POST", S, "role_permissions", {"role": "inventory_manager", "permission": "reverse_payable"})
    s, d = rpc(S, "reverse_purchase_invoice", {"p_bill_id": i, "p_reason": "supplier billed twice"}, manager)
    C.check("role holding reverse_payable can reverse", s == 200 and d.get("ok") is True, d)
    svc("DELETE", S, "role_permissions", qs="?role=eq.inventory_manager&permission=eq.reverse_payable")
    r = row(S, i)
    C.check("recorded: cancelled, reason, actor, time", r["status"] == "cancelled" and r["reversal_reason"] == "supplier billed twice" and r["reversed_by"] and r["reversed_at"])
    je = svc("GET", S, "journal_entries", qs=f"?reference_id=eq.{i}&select=id,reference_type")[1]
    C.check("journal: original kept + mirror added", sorted(x["reference_type"] for x in je) == ["purchase_invoice", "purchase_invoice_reversal"], je)
    lines = svc("GET", S, "journal_entry_lines", qs="?select=journal_entry_id,debit,credit&journal_entry_id=in.(" + ",".join(x["id"] for x in je) + ")")[1]
    C.check("journal nets to zero", round(sum(float(l["debit"]) - float(l["credit"]) for l in lines), 2) == 0 and round(sum(float(l["debit"]) for l in lines), 2) > 0, lines)
    C.check("physical stock untouched", stock(S) == before)
    s, d = rpc(S, "reverse_purchase_invoice", {"p_bill_id": i, "p_reason": "second attempt here"}, admin)
    C.check("second reversal refused, no extra journal", s >= 400 and "already" in json.dumps(d) and len(svc("GET", S, "journal_entries", qs=f"?reference_id=eq.{i}&select=id")[1]) == 2, d)
    s, d = svc("PATCH", S, "purchase_invoices", {"notes": "tamper"}, f"?id=eq.{i}"); C.check("reversed bill cannot be edited", s >= 400, (s, d))
    s, d = svc("DELETE", S, "purchase_invoices", qs=f"?id=eq.{i}"); C.check("reversed bill cannot be deleted", s >= 400, (s, d))
    # payments block
    paid = bill(S, paid=1180); part = bill(S, paid=300)
    for label, x in (("paid", paid), ("partially paid", part)):
        s, d = rpc(S, "reverse_purchase_invoice", {"p_bill_id": x, "p_reason": "supplier credit note"}, admin)
        C.check(f"{label} bill: payments must be reversed first", s >= 400 and "payments" in json.dumps(d), d)
        C.check(f"{label} bill unchanged", row(S, x)["reversed_at"] is None)
    svc("DELETE", S, "purchase_payments", qs=f"?purchase_invoice_id=eq.{part}")
    s, d = rpc(S, "reverse_purchase_invoice", {"p_bill_id": part, "p_reason": "supplier credit note"}, admin)
    C.check("after the payment is reversed, the bill reverses", s == 200, d)
    dr = bill(S, "draft"); s, d = svc("PATCH", S, "purchase_invoices", {"status": "cancelled"}, f"?id=eq.{dr}"); C.check("draft can be cancelled (never posted)", s in (200, 204), (s, d))
    # stock info for a bill whose PO received stock
    mat = svc("GET", S, "materials", qs="?select=id&limit=1")[1]
    if mat:
        s, po = svc("POST", S, "purchase_orders", {"po_number": f"ZQA-PO-{S}", "supplier_name": "ZQA Supplier", "notes": TAG}); assert s in (200, 201), po
        s, it = svc("POST", S, "purchase_order_items", {"purchase_order_id": po[0]["id"], "material_id": mat[0]["id"], "quantity_ordered": 10}); assert s in (200, 201), it
        svc("POST", S, "purchase_order_receipts", {"purchase_order_item_id": it[0]["id"], "quantity": 7, "bill_no": "ZQA-B"})
        b = bill(S, po=po[0]["id"])
        s, d = rpc(S, "purchase_bill_stock_info", {"p_bill_id": b}, admin)
        C.check("stock info reports the received stock", s == 200 and d.get("receipt_count") == 1 and float(d.get("received_quantity")) == 7, d)
        before = stock(S)
        s, d = rpc(S, "reverse_purchase_invoice", {"p_bill_id": b, "p_reason": "goods rejected by supplier"}, admin)
        C.check("bill that added stock reverses; stock unchanged (Option 1)", s == 200 and stock(S) == before, d)
        s, d = rpc(S, "purchase_bill_stock_info", {"p_bill_id": b}, ANON); C.check("anon cannot read stock info", s >= 400, (s, d))
    else:
        print("   (no materials in this portal; stock-info check skipped)")

a = bill("public"); b = bill("cooker")
s, d = rpc("cooker", "reverse_purchase_invoice", {"p_bill_id": a, "p_reason": "wrong portal attempt"}, admin)
C.check("a Houseware bill id is not found from Cookers", s >= 400 and "not found" in json.dumps(d), d)
s, d = rpc("public", "reverse_purchase_invoice", {"p_bill_id": a, "p_reason": "anonymous try now"}, ANON)
C.check("anonymous caller refused", s >= 400, (s, d))
cleanup()
C.finish()
