"""Atomic idempotent invoice + payment creation on STAGING (migration 00103), both portals, real login + RLS.
Crash model: any failure inside the function rolls back the record AND its idempotency claim together."""
import sys, uuid, threading; sys.path.insert(0, __file__.rsplit("/", 1)[0])
from lib import *

TAG = "ZQA atomic"
def cleanup():
    for S in ("public", "cooker"):
        sql(f"""begin; alter table {S}.invoices disable trigger guard_invoice_reversal;
          delete from {S}.journal_entry_lines where journal_entry_id in (select id from {S}.journal_entries where reference_id in (select id from {S}.invoices where notes = '{TAG}'));
          delete from {S}.journal_entries where reference_id in (select id from {S}.invoices where notes = '{TAG}');
          delete from {S}.payments where invoice_id in (select id from {S}.invoices where notes = '{TAG}');
          delete from {S}.invoice_items where invoice_id in (select id from {S}.invoices where notes = '{TAG}');
          delete from {S}.invoices where notes = '{TAG}';
          delete from {S}.request_dedupe where action in ('createInvoice','createPayment') and key like '%:{ZQA_SUFFIX}';
          alter table {S}.invoices enable trigger guard_invoice_reversal; commit;""")
ZQA_SUFFIX = "00000000-0000-4000-8000-0000000000aa"   # request IDs ending like this are ours; see rid()

def rid(): return str(uuid.uuid4())[:-12] + ZQA_SUFFIX[-12:]
cleanup()
C = Checker()
tok = login(ENV["QA_ADMIN_EMAIL"])
uid = http("GET", "/auth/v1/user", ANON, token=tok)[1]["id"]
def key(action, r=None): return f"{uid}:{action}:{r or rid()}"
inv = lambda items=None, **kw: {"customer_name": "ZQA Customer", "tax_rate": 18, "issue_date": "2026-12-11", "due_date": "2027-01-10", "notes": TAG, **kw}
ITEMS = [{"description": "ZQA widget", "quantity": 2, "unit_price": 500}]
def call(S, fn, args): return rpc(S, fn, args, tok)
def n_invoices(S): return len(svc("GET", S, "invoices", qs=f"?notes=eq.{TAG.replace(' ', '%20')}&select=id")[1])
def claim(S, k): return svc("GET", S, "request_dedupe", qs=f"?key=eq.{k}&select=status,result_id")[1]

def burst(S, fn, args, n=8):
    out = [None] * n
    def w(i): out[i] = call(S, fn, args)
    ts = [threading.Thread(target=w, args=(i,)) for i in range(n)]; [t.start() for t in ts]; [t.join() for t in ts]
    return out

for S in ("public", "cooker"):
    print(f"===== portal {S}")
    k = key("createInvoice")
    res = burst(S, "create_invoice_atomic", {"p_key": k, "p_invoice": inv(), "p_items": ITEMS})
    ids = {r[1]["data"]["id"] for r in res if r[0] == 200}
    C.check("8 concurrent calls, same key -> exactly one invoice", n_invoices(S) == 1 and len(ids) == 1 and all(r[0] == 200 for r in res), [(r[0]) for r in res])
    C.check("the record and its completed claim exist together", claim(S, k) and claim(S, k)[0]["status"] == "completed" and claim(S, k)[0]["result_id"] in ids, claim(S, k))
    s, d = call(S, "create_invoice_atomic", {"p_key": k, "p_invoice": inv(), "p_items": ITEMS})
    C.check("later retry returns the SAME invoice, flagged alreadySaved", s == 200 and d["data"]["id"] in ids and d.get("alreadySaved") is True, d)
    C.check("still one invoice", n_invoices(S) == 1)
    C.check("line items written in the same transaction", len(svc("GET", S, "invoice_items", qs=f"?invoice_id=eq.{list(ids)[0]}&select=id")[1]) == 1)

    # crash simulation: the error happens AFTER the invoice insert, inside the function
    k2 = key("createInvoice")
    s, d = call(S, "create_invoice_atomic", {"p_key": k2, "p_invoice": inv(), "p_items": [{"description": "bad", "quantity": "not-a-number", "unit_price": 1}]})
    C.check("failure after the invoice insert is refused", s >= 400, (s, d))
    C.check("rolled back: no orphan invoice and NO claim left behind", n_invoices(S) == 1 and claim(S, k2) == [], (n_invoices(S), claim(S, k2)))
    s, d = call(S, "create_invoice_atomic", {"p_key": k2, "p_invoice": inv(), "p_items": ITEMS})
    C.check("retry with the same key after the failure succeeds exactly once", s == 200 and n_invoices(S) == 2 and not d.get("alreadySaved"), (s, d))
    k3 = key("createInvoice")
    s, d = call(S, "create_invoice_atomic", {"p_key": k3, "p_invoice": inv(), "p_items": []})
    C.check("empty line items refused, nothing saved, claim released", s >= 400 and n_invoices(S) == 2 and claim(S, k3) == [], (s, d))
    # intentional identical entries
    ka, kb = key("createInvoice"), key("createInvoice")
    call(S, "create_invoice_atomic", {"p_key": ka, "p_invoice": inv(), "p_items": ITEMS}); call(S, "create_invoice_atomic", {"p_key": kb, "p_invoice": inv(), "p_items": ITEMS})
    C.check("two intentional identical invoices (different keys) both saved", n_invoices(S) == 4, n_invoices(S))
    # key of another user is refused
    s, d = call(S, "create_invoice_atomic", {"p_key": f"{uuid.uuid4()}:createInvoice:{rid()}", "p_invoice": inv(), "p_items": ITEMS})
    C.check("a key belonging to another user is refused", s >= 400 and n_invoices(S) == 4, (s, d))
    s, d = call(S, "create_invoice_atomic", {"p_key": key("createPayment"), "p_invoice": inv(), "p_items": ITEMS})
    C.check("a key for a different action is refused", s >= 400, (s, d))

    # payments
    pinv = list(ids)[0]; svc("PATCH", S, "invoices", {"status": "sent"}, f"?id=eq.{pinv}")   # total 1000 + 18% = 1180
    pk = key("createPayment")
    res = burst(S, "create_payment_atomic", {"p_key": pk, "p_payment": {"invoice_id": pinv, "amount": 300, "method": "cash", "payment_date": "2026-12-11"}})
    pays = svc("GET", S, "payments", qs=f"?invoice_id=eq.{pinv}&select=id,amount")[1]
    C.check("8 concurrent identical payment requests -> one payment of 300", len(pays) == 1 and float(pays[0]["amount"]) == 300 and all(r[0] == 200 for r in res), (pays, [r[0] for r in res]))
    s, d = call(S, "create_payment_atomic", {"p_key": pk, "p_payment": {"invoice_id": pinv, "amount": 300, "method": "cash", "payment_date": "2026-12-11"}})
    C.check("payment retry returns the same payment", s == 200 and d["data"]["id"] == pays[0]["id"] and d.get("alreadySaved"), d)
    # two DIFFERENT payments racing for a balance of 880: 600 + 600 must not both succeed
    ra = [None, None]
    def pay(i): ra[i] = call(S, "create_payment_atomic", {"p_key": key("createPayment"), "p_payment": {"invoice_id": pinv, "amount": 600, "method": "upi", "payment_date": "2026-12-11"}})
    ts = [threading.Thread(target=pay, args=(i,)) for i in (0, 1)]; [t.start() for t in ts]; [t.join() for t in ts]
    ok = sum(1 for r in ra if r[0] == 200)
    C.check("racing payments cannot overpay: exactly one of two 600 payments succeeds", ok == 1, [r[0] for r in ra])
    row = svc("GET", S, "invoices", qs=f"?id=eq.{pinv}&select=amount_paid,status,total_amount")[1][0]
    C.check("invoice totals consistent (900 paid of 1180, partially paid)", float(row["amount_paid"]) == 900 and row["status"] == "partially_paid", row)
    s, d = call(S, "create_payment_atomic", {"p_key": key("createPayment"), "p_payment": {"invoice_id": pinv, "amount": 1000, "method": "cash", "payment_date": "2026-12-11"}})
    C.check("over-balance payment refused with the amount due", s >= 400 and "exceeds" in json.dumps(d), d)

print("===== portal isolation of keys")
shared = rid()
for S in ("public", "cooker"):
    call(S, "create_invoice_atomic", {"p_key": key("createInvoice", shared), "p_invoice": inv(), "p_items": ITEMS})
C.check("same request key in both portals creates one record in each", all(len(claim(S, key("createInvoice", shared))) == 1 for S in ("public", "cooker")))
cleanup()
C.check("fixtures cleaned up", n_invoices("public") == 0 and n_invoices("cooker") == 0)
C.finish()
