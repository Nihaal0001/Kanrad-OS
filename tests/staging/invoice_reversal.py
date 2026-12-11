"""Invoice reversal workflow on STAGING, both portals, through real logins + RLS. ZQA fixtures, cleaned up afterwards."""
import sys; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *

def cleanup():
    """Staging only: the guard trigger forbids deleting reversed invoices, so bypass it inside one transaction."""
    for S in ("public", "cooker"):
        sql(f"""begin; alter table {S}.invoices disable trigger guard_invoice_reversal;
          delete from {S}.journal_entry_lines where journal_entry_id in (select id from {S}.journal_entries where reference_id in (select id from {S}.invoices where notes = 'ZQA reversal test'));
          delete from {S}.journal_entries where reference_id in (select id from {S}.invoices where notes = 'ZQA reversal test');
          delete from {S}.payments where invoice_id in (select id from {S}.invoices where notes = 'ZQA reversal test');
          delete from {S}.invoices where notes = 'ZQA reversal test';
          alter table {S}.invoices enable trigger guard_invoice_reversal; commit;""")

cleanup()
C = Checker()
admin = login(ENV["QA_ADMIN_EMAIL"]); worker = login(ENV["QA_WORKER_EMAIL"]); manager = login(ENV["QA_MANAGER_EMAIL"])
made = {"public": [], "cooker": []}

def invoice(schema, status="sent", paid=0):
    s, d = svc("POST", schema, "invoices", {"invoice_number": "", "customer_name": "ZQA Customer", "subtotal": 1000, "tax_rate": 18,
        "status": "draft", "issue_date": "2026-12-11", "due_date": "2027-01-10", "notes": "ZQA reversal test"})
    assert s in (200, 201), d
    inv = d[0]; made[schema].append(inv["id"])
    if status != "draft": svc("PATCH", schema, "invoices", {"status": status}, f"?id=eq.{inv['id']}")
    if paid:
        s, d = svc("POST", schema, "payments", {"invoice_id": inv["id"], "amount": paid, "method": "bank_transfer", "payment_date": "2026-12-11", "notes": "ZQA"})
        assert s in (200, 201), d
    return inv["id"]

def inv(schema, i): return svc("GET", schema, "invoices", qs=f"?id=eq.{i}&select=*")[1][0]

for S in ("public", "cooker"):
    print(f"===== portal {S}")
    # unauthorized
    i = invoice(S)
    s, d = rpc(S, "reverse_invoice", {"p_invoice_id": i, "p_reason": "wrong customer billed"}, worker)
    C.check("worker cannot reverse", s >= 400 and "permission" in json.dumps(d), d)
    s, d = rpc(S, "reverse_invoice", {"p_invoice_id": i, "p_reason": "wrong customer billed"}, manager)
    C.check("manager without the permission cannot reverse", s >= 400 and "permission" in json.dumps(d), d)
    C.check("invoice untouched after refusals", inv(S, i)["status"] == "sent" and inv(S, i)["reversed_at"] is None)
    # reason required
    s, d = rpc(S, "reverse_invoice", {"p_invoice_id": i, "p_reason": "  no "}, admin)
    C.check("short/blank reason refused", s >= 400 and "reason" in json.dumps(d), d)
    # plain status change to cancelled is blocked for a posted invoice
    s, d = svc("PATCH", S, "invoices", {"status": "cancelled"}, f"?id=eq.{i}")
    C.check("posted invoice cannot be cancelled by a plain update", s >= 400, (s, d))
    # permission can be granted to a Finance-type role without role-name matching
    svc("POST", S, "role_permissions", {"role": "inventory_manager", "permission": "reverse_invoice"})
    s, d = rpc(S, "reverse_invoice", {"p_invoice_id": i, "p_reason": "wrong customer billed"}, manager)
    C.check("role holding reverse_invoice can reverse", s == 200 and d.get("ok") is True, d)
    svc("DELETE", S, "role_permissions", qs="?role=eq.inventory_manager&permission=eq.reverse_invoice")
    row = inv(S, i)
    C.check("reversal recorded: cancelled, reason, actor, time, number kept", row["status"] == "cancelled" and row["reversal_reason"] == "wrong customer billed" and row["reversed_by"] and row["reversed_at"] and row["invoice_number"])
    je = svc("GET", S, "journal_entries", qs=f"?reference_id=eq.{i}&select=id,reference_type")[1]
    C.check("journal: original kept + mirror entry added", sorted(r["reference_type"] for r in je) == ["invoice", "invoice_reversal"], je)
    # repeat
    s, d = rpc(S, "reverse_invoice", {"p_invoice_id": i, "p_reason": "second attempt here"}, admin)
    C.check("second reversal refused", s >= 400 and "already" in json.dumps(d), d)
    C.check("second attempt did not add journal entries", len(svc("GET", S, "journal_entries", qs=f"?reference_id=eq.{i}&select=id")[1]) == 2)
    # immutability
    s, d = svc("PATCH", S, "invoices", {"notes": "tamper"}, f"?id=eq.{i}"); C.check("reversed invoice cannot be edited", s >= 400, (s, d))
    s, d = svc("DELETE", S, "invoices", qs=f"?id=eq.{i}"); C.check("reversed invoice cannot be deleted", s >= 400, (s, d))
    # paid / partially paid
    paid = invoice(S, "sent", 1180); part = invoice(S, "sent", 300)
    C.check("fixtures: paid and partially paid", inv(S, paid)["status"] == "paid" and inv(S, part)["status"] == "partially_paid", (inv(S, paid)["status"], inv(S, part)["status"]))
    for label, x in (("paid", paid), ("partially paid", part)):
        s, d = rpc(S, "reverse_invoice", {"p_invoice_id": x, "p_reason": "customer returned goods"}, admin)
        C.check(f"{label} invoice: payments must be reversed first", s >= 400 and "payments" in json.dumps(d), d)
        C.check(f"{label} invoice unchanged", inv(S, x)["reversed_at"] is None and inv(S, x)["status"] in ("paid", "partially_paid"))
    # after removing payments the invoice can be reversed
    svc("DELETE", S, "payments", qs=f"?invoice_id=eq.{part}")
    s, d = rpc(S, "reverse_invoice", {"p_invoice_id": part, "p_reason": "customer returned goods"}, admin)
    C.check("after payments are reversed, the invoice reverses", s == 200, d)
    # draft can still be cancelled the ordinary way (never posted)
    dr = invoice(S, "draft"); s, d = svc("PATCH", S, "invoices", {"status": "cancelled"}, f"?id=eq.{dr}"); C.check("draft can be cancelled (never posted)", s in (200, 204), (s, d))

print("===== cross-portal")
a = invoice("public"); b = invoice("cooker")
s, d = rpc("cooker", "reverse_invoice", {"p_invoice_id": a, "p_reason": "wrong portal attempt"}, admin)
C.check("a Houseware invoice id is not found from Cookers", s >= 400 and "not found" in json.dumps(d), d)
s, d = rpc("public", "reverse_invoice", {"p_invoice_id": b, "p_reason": "wrong portal attempt"}, admin)
C.check("a Cooker invoice id is not found from Houseware", s >= 400 and "not found" in json.dumps(d), d)
C.check("both untouched", inv("public", a)["reversed_at"] is None and inv("cooker", b)["reversed_at"] is None)
# anon
s, d = rpc("public", "reverse_invoice", {"p_invoice_id": a, "p_reason": "anonymous try"}, ANON)
C.check("anonymous caller refused", s >= 400, (s, d))

cleanup()
left = [len(svc("GET", S, "invoices", qs="?notes=eq.ZQA%20reversal%20test&select=id")[1]) for S in made]
C.check("ZQA invoices cleaned up", left == [0, 0], left)
C.finish()
