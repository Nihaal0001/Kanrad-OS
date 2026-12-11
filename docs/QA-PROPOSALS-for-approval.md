# Proposals needing your approval before anything is built (11 Dec 2026)

Nothing below is implemented. A draft payable-reversal migration exists only outside the repo and has NOT been applied anywhere.

## A. Payable (purchase bill) reversal — finding 20

### What exists today (facts from the schema)
- A bill is posted when its status goes `draft → received`: journal **DR 6800 Purchase expense = subtotal, DR 1400 GST input credit = tax, CR 2100 Accounts payable = total**.
- A payment on a bill posts **DR 2100 Payable cleared = amount** (and the cash/bank side).
- Bills created by **Add Stock** or **Scan Bill** also write stock: a ledger row `type=purchase_in, reference_type=purchase_invoice, reference_id=<bill id>` per line, a `stock_batches` row (FIFO layer), and update the material's weighted-average cost. Bills created by hand on the Payables screen, and bills made from a purchase order, do NOT write stock. Goods receipt against a purchase order is a separate action (`receivePurchaseOrderItem`).
- Today anyone signed in can set a bill to `cancelled` with no reason, and deletion removes its journal entries.

### Option 1 — accounting-only reversal (recommended default)
Mirrors the invoice reversal already built and tested:
1. Permission: admin, or a role granted `reverse_payable` in the role matrix (admin-only by default).
2. Reason (5+ characters) required; actor and time stored on the bill; bill number and rows kept; status becomes `cancelled`; the bill is then immutable and cannot be reversed twice.
3. Refused while the bill has payments: reverse those payments first (blocker named).
4. Journal: original entries stay; a mirror entry is added: **DR 2100 total, CR 6800 subtotal, CR 1400 tax**. Cancelled bills drop out of payables, outstanding and expense reports.
5. **Stock is NOT touched** — goods already received stay received, the material's average cost and FIFO layers stay as they were. The reversal screen says so explicitly and, when the bill came from Add Stock / Scan Bill, tells the user the stock lines still exist and offers a separate stock adjustment.

### Option 2 — reverse the bill AND the stock it created (Add Stock / Scan Bill bills only)
Everything in Option 1, plus in the same transaction, for each ledger row with `reference_id = bill id`: a compensating ledger row of exactly the same quantity (`type=adjustment`, referencing the original). Blocked, with the blocker named, when: current stock is below the quantity to take out; the FIFO layer for that line was already partly consumed by production; or the bill's receipt was linked to a purchase order that is now fully received. **Limits you must accept:** the material's weighted-average cost is NOT recomputed (it would need a decision on whether to roll cost back), and `stock_batches` rows are not linked to the bill today, so the layer to retire is matched by material + quantity + date (a new link column would be added by the migration).

### Not proposed
Reversing a purchase-order goods receipt as a side effect of reversing a bill. A goods receipt is a physical event; I will not tie it to a bill reversal unless you say so.

**Decision needed:** Option 1 only, or Option 1 now and Option 2 later, or Option 2 now? Recommended: Option 1 now.

## B. Material deactivation — finding 5

Today: "Delete" on a material already just sets `is_active=false` (history is kept); there is no check and no permission beyond being signed in.

Proposed rule (recommended):
| Situation | Behaviour |
|---|---|
| Open purchase order lines (not received/cancelled) reference it | **Blocked**: "Used on open PO KH-PO-… — receive or cancel it first" |
| Stock on hand > 0 | **Allowed after a warning** showing the quantity and value; the stock stays in reports as inactive stock |
| Active BOM uses it | **Allowed after a warning** listing the products; those BOMs keep working but the material no longer appears in pickers |
| Only history references it | Allowed, with a normal confirmation |
Also: only admins (or `inventory` permission holders) may deactivate; a reactivate action restores it; the audit log records who and why.
Consequence to approve: products whose BOM uses an inactive material will show it greyed-out and still cost it at its last cost.

**Decision needed:** approve the table, or tell me which rows to change.

## C. Production slowness / progress — finding 4
`logDailyProduction` performs about 20 sequential database round trips (costing check, existing log, order, BOM, upsert, then per-material stock and FIFO-batch updates). From the Vercel region to Supabase this plausibly accounts for the reported 15–20 s; the dialog already shows "Saving…". The structural fix is one database function doing the whole consumption in a single transaction (faster and atomic). It touches inventory costing, so I will not build it without your go-ahead. Needs a measured browser timing on staging first.
