"""Dispatch reversal workflow on STAGING, both portals, through real logins + RLS. ZQA fixtures, cleaned up afterwards."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *

TAG = "ZQA-DSP"
def cleanup():
    for S in ("public", "cooker"):
        sql(f"""begin; alter table {S}.dispatch_reversals disable trigger guard_dispatch_reversals;
          alter table {S}.invoices disable trigger guard_invoice_reversal;
          delete from {S}.dispatch_reversals where order_id in (select id from {S}.orders where style_name like '{TAG}%') or warehouse_item_id in (select id from {S}.warehouse_items where item_name like '{TAG}%');
          delete from {S}.shipments where bill_no like '{TAG}%';
          delete from {S}.journal_entry_lines where journal_entry_id in (select id from {S}.journal_entries where reference_id in (select id from {S}.invoices where bill_no like '{TAG}%'));
          delete from {S}.journal_entries where reference_id in (select id from {S}.invoices where bill_no like '{TAG}%');
          delete from {S}.payments where invoice_id in (select id from {S}.invoices where bill_no like '{TAG}%');
          delete from {S}.invoices where bill_no like '{TAG}%';
          delete from {S}.warehouse_dispatches where bill_no like '{TAG}%' or item_name like '{TAG}%';
          delete from {S}.warehouse_items where item_name like '{TAG}%';
          delete from {S}.orders where style_name like '{TAG}%';
          alter table {S}.invoices enable trigger guard_invoice_reversal; alter table {S}.dispatch_reversals enable trigger guard_dispatch_reversals; commit;""")

cleanup()
C = Checker()
admin = login(ENV["QA_ADMIN_EMAIL"]); worker = login(ENV["QA_WORKER_EMAIL"]); manager = login(ENV["QA_MANAGER_EMAIL"])

def one(S, table, body):
    s, d = svc("POST", S, table, body); assert s in (200, 201), (table, d); return d[0]
def get(S, table, i, col="id"): return svc("GET", S, table, qs=f"?{col}=eq.{i}&select=*")[1][0]
def order(S, status="completed"): return one(S, "orders", {"order_number": "", "style_name": f"{TAG} order", "deadline": "2027-01-01", "status": status, "total_quantity": 10})["id"]
def stock(S, qty, order_id=None, location="Rack A", status="in_warehouse"):
    return one(S, "warehouse_items", {"item_name": f"{TAG} item", "sku": f"{TAG}-SKU", "quantity": qty, "unit": "pcs", "location": location, "status": status, "entry_date": "2026-12-01", "order_id": order_id})["id"]
def dispatch(S, item, order_id, qty, bill):
    """What dispatchWarehouseSku does for one row: reduce stock, log the dispatch."""
    it = get(S, "warehouse_items", item); newq = float(it["quantity"]) - qty
    svc("PATCH", S, "warehouse_items", {"quantity": newq, **({"status": "dispatched", "exit_date": "2026-12-11"} if newq <= 0 else {})}, f"?id=eq.{item}")
    return one(S, "warehouse_dispatches", {"warehouse_item_id": item, "order_id": order_id, "quantity": qty, "bill_no": bill, "item_name": f"{TAG} item", "brand": "ZQA"})["id"]
def invoice(S, order_id, bill, status="sent", paid=0):
    inv = one(S, "invoices", {"invoice_number": "", "customer_name": "ZQA Customer", "subtotal": 1000, "tax_rate": 18, "status": "draft", "issue_date": "2026-12-11", "due_date": "2027-01-10", "order_id": order_id, "bill_no": bill})
    svc("PATCH", S, "invoices", {"status": status}, f"?id=eq.{inv['id']}")
    if paid: svc("POST", S, "payments", {"invoice_id": inv["id"], "amount": paid, "method": "cash", "payment_date": "2026-12-11"})
    return inv["id"]
def qty(S, item): return float(get(S, "warehouse_items", item)["quantity"])
def rev(S, order_id, tok, reason="customer cancelled the order"): return rpc(S, "reverse_order_dispatch", {"p_order_id": order_id, "p_reason": reason}, tok)
def msg(d): return json.dumps(d)

for S in ("public", "cooker"):
    print(f"===== portal {S}")
    # 1. dispatch that reduced stock, with an invoice raised for it
    o = order(S, "dispatched"); it = stock(S, 10, o); dsp = dispatch(S, it, o, 4, f"{TAG}-1"); inv = invoice(S, o, f"{TAG}-1")
    C.check("dispatch reduced stock 10 -> 6", qty(S, it) == 6, qty(S, it))
    s, d = rev(S, o, worker); C.check("worker cannot reverse a dispatch", s >= 400 and "permission" in msg(d), d)
    s, d = rev(S, o, manager); C.check("role without reverse_dispatch cannot reverse", s >= 400 and "permission" in msg(d), d)
    s, d = rev(S, o, admin, " no "); C.check("short reason refused", s >= 400 and "reason" in msg(d), d)
    s, d = rev(S, o, admin); C.check("blocked while its invoice is active, blocker named", s >= 400 and "invoice" in msg(d) and f"{TAG}-1" in msg(d), d)
    C.check("nothing changed by the refusals", qty(S, it) == 6 and not svc("GET", S, "dispatch_reversals", qs=f"?order_id=eq.{o}")[1])
    svc("POST", S, "payments", {"invoice_id": inv, "amount": 100, "method": "cash", "payment_date": "2026-12-11"})
    rpc(S, "reverse_invoice", {"p_invoice_id": inv, "p_reason": "wrong goods billed"}, admin)
    C.check("a paid/part-paid invoice keeps blocking (must reverse payments + invoice first)", get(S, "invoices", inv)["reversed_at"] is None)
    s, d = rev(S, o, admin); C.check("still blocked by the part-paid invoice", s >= 400 and "invoice" in msg(d), d)
    svc("DELETE", S, "payments", qs=f"?invoice_id=eq.{inv}")
    s, d = rpc(S, "reverse_invoice", {"p_invoice_id": inv, "p_reason": "wrong goods billed"}, admin); C.check("invoice reversed first", s == 200, d)
    s, d = rev(S, o, admin)
    C.check("reversal succeeds once the invoice is reversed", s == 200 and d.get("movements_reversed") == 1 and float(d["quantity_restored"]) == 4, d)
    C.check("exact original quantity restored to the same row (6 -> 10), back in warehouse", qty(S, it) == 10 and get(S, "warehouse_items", it)["status"] == "in_warehouse")
    C.check("original dispatch row preserved", float(get(S, "warehouse_dispatches", dsp)["quantity"]) == 4)
    rv = svc("GET", S, "dispatch_reversals", qs=f"?dispatch_id=eq.{dsp}&select=*")[1]
    C.check("reversal audited: reason, actor, time, quantity", len(rv) == 1 and rv[0]["reason"] == "customer cancelled the order" and rv[0]["reversed_by"] and rv[0]["reversed_at"] and float(rv[0]["quantity_restored"]) == 4, rv)
    C.check("order no longer 'dispatched'", get(S, "orders", o)["status"] == "completed")
    s, d = rev(S, o, admin); C.check("repeat reversal refused", s >= 400, d)
    C.check("stock NOT restored twice", qty(S, it) == 10)
    s, d = rpc(S, "reverse_dispatch", {"p_dispatch_id": dsp, "p_reason": "second attempt here"}, admin); C.check("repeat by dispatch id refused", s >= 400 and "already" in msg(d), d)
    s, d = svc("PATCH", S, "warehouse_dispatches", {"quantity": 99}, f"?id=eq.{dsp}"); C.check("dispatch history cannot be edited", s >= 400, (s, d))
    s, d = svc("DELETE", S, "dispatch_reversals", qs=f"?dispatch_id=eq.{dsp}"); C.check("reversal history cannot be deleted", s >= 400, (s, d))

    # 2. partial quantities (two dispatches), stock changed in between
    o2 = order(S, "completed"); it2 = stock(S, 10, o2); d1 = dispatch(S, it2, o2, 3, f"{TAG}-2a"); d2 = dispatch(S, it2, o2, 2, f"{TAG}-2b")
    svc("PATCH", S, "warehouse_items", {"quantity": 9}, f"?id=eq.{it2}")  # someone adjusted stock after dispatching: 5 -> 9
    s, d = rev(S, o2, admin)
    C.check("partial quantities: both movements reversed, exact amounts added to current stock (9 + 3 + 2)", s == 200 and d["movements_reversed"] == 2 and qty(S, it2) == 14, (d, qty(S, it2)))

    # 3. multiple warehouses (unlinked stock in two locations), reversed one dispatch at a time
    a = stock(S, 8, None, "Warehouse A"); b = stock(S, 5, None, "Warehouse B")
    da = dispatch(S, a, None, 8, f"{TAG}-3a"); db_ = dispatch(S, b, None, 2, f"{TAG}-3b")
    C.check("fixtures: A emptied, B reduced", qty(S, a) == 0 and get(S, "warehouse_items", a)["status"] == "dispatched" and qty(S, b) == 3)
    s, d = rpc(S, "reverse_dispatch", {"p_dispatch_id": da, "p_reason": "dispatched by mistake"}, admin)
    C.check("warehouse A restored to its own row and back in stock", s == 200 and qty(S, a) == 8 and get(S, "warehouse_items", a)["status"] == "in_warehouse" and qty(S, b) == 3, (d, qty(S, a), qty(S, b)))
    s, d = rpc(S, "reverse_dispatch", {"p_dispatch_id": db_, "p_reason": "dispatched by mistake"}, admin)
    C.check("warehouse B restored independently (3 -> 5)", s == 200 and qty(S, b) == 5 and qty(S, a) == 8, (d, qty(S, a), qty(S, b)))

    # 4. dispatched order that never moved stock (status set directly)
    o4 = order(S, "dispatched")
    s, d = rev(S, o4, admin)
    C.check("no-movement dispatch: reversed with zero stock movement", s == 200 and d["movements_reversed"] == 0 and get(S, "orders", o4)["status"] == "completed", d)
    C.check("no-movement reversal is audited with 0 quantity", [float(r["quantity_restored"]) for r in svc("GET", S, "dispatch_reversals", qs=f"?order_id=eq.{o4}")[1]] == [0.0])
    s, d = rev(S, o4, admin); C.check("repeat refused (nothing left to reverse)", s >= 400, d)

    # 5. later dependency: shipment recorded
    o5 = order(S, "dispatched"); it5 = stock(S, 6, o5); dispatch(S, it5, o5, 6, f"{TAG}-5")
    one(S, "shipments", {"shipment_number": f"{TAG}-SH", "order_id": o5, "customer_name": "ZQA Customer", "status": "in_transit", "warehouse_item_id": it5, "bill_no": f"{TAG}-5", "quantity": 6})
    s, d = rev(S, o5, admin); C.check("blocked by a recorded shipment, blocker named", s >= 400 and "shipment" in msg(d), d)
    C.check("blocked reversal changed nothing", qty(S, it5) == 0 and get(S, "orders", o5)["status"] == "dispatched")

    # 6. atomic: a later row restorable, an earlier row blocked -> nothing restored
    o6 = order(S, "dispatched"); it6 = stock(S, 10, o6)
    dispatch(S, it6, o6, 4, f"{TAG}-6a"); invoice(S, o6, f"{TAG}-6a")      # older dispatch has an active invoice
    dispatch(S, it6, o6, 3, f"{TAG}-6b")                                    # newer dispatch has none
    s, d = rev(S, o6, admin)
    C.check("atomic: blocked by the older row's invoice", s >= 400 and "invoice" in msg(d), d)
    C.check("atomic: the newer row was NOT restored either (stock still 3)", qty(S, it6) == 3 and not svc("GET", S, "dispatch_reversals", qs=f"?order_id=eq.{o6}")[1])

print("===== cross-portal")
oa = order("public", "dispatched"); ob = order("cooker", "dispatched")
s, d = rpc("cooker", "reverse_order_dispatch", {"p_order_id": oa, "p_reason": "wrong portal attempt"}, admin); C.check("a Houseware order is not found from Cookers", s >= 400 and "not found" in msg(d), d)
s, d = rpc("public", "reverse_order_dispatch", {"p_order_id": ob, "p_reason": "wrong portal attempt"}, admin); C.check("a Cooker order is not found from Houseware", s >= 400 and "not found" in msg(d), d)
C.check("both orders still dispatched", get("public", "orders", oa)["status"] == "dispatched" and get("cooker", "orders", ob)["status"] == "dispatched")
s, d = rpc("public", "reverse_order_dispatch", {"p_order_id": oa, "p_reason": "anonymous attempt"}, ANON); C.check("anonymous caller refused", s >= 400, (s, d))

cleanup()
left = [len(svc("GET", S, "orders", qs=f"?style_name=like.{TAG}*&select=id")[1]) + len(svc("GET", S, "warehouse_items", qs=f"?item_name=like.{TAG}*&select=id")[1]) for S in ("public", "cooker")]
C.check("ZQA fixtures cleaned up", left == [0, 0], left)
C.finish()
