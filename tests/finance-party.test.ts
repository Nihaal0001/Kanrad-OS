import test from "node:test"
import assert from "node:assert/strict"
import { buildPartyFinance, financePartyKey, matchesFinanceParty, resolveFinanceParty, summarizePartyEntries,
  type FinancePartyData } from "../src/lib/finance-party"
import { expenseSchema } from "../src/lib/validators/expenses"
import { expenseImportDraftSchema } from "../src/lib/validators/finance-import"

function fixture(): FinancePartyData {
  return {
    customers: [{ id: "c1", name: "Alpha Works", code: "CUS-001" }, { id: "c2", name: "No Activity" }],
    suppliers: [{ id: "s1", name: "Alpha Works", supplier_code: "SUP-010" }],
    orders: [{ id: "o1", customer_id: "c1", order_number: "ORD-1" }],
    purchase_orders: [{ id: "po1", supplier_id: "s1" }],
    invoices: [{ id: "i1", order_id: "o1", customer_id: "c1", customer_name: "Old Alpha Name", issue_date: "2026-12-01", due_date: "2026-12-20", total_amount: 100, status: "paid" }],
    purchase_invoices: [{ id: "b1", purchase_order_id: "po1", supplier_name: "Alpha Works", invoice_date: "2026-12-02", total_amount: 200, status: "received" }],
    payments: [{ id: "p1", invoice_id: "i1", payment_date: "2026-12-03", amount: 100 }],
    purchase_payments: [{ id: "pp1", purchase_invoice_id: "b1", payment_date: "2026-12-04", amount: 50 }],
    expenses: [{ id: "e1", supplier_id: "s1", amount: 10, expense_date: "2026-12-05" },
      { id: "e2", amount: 99, expense_date: "2026-12-06" }],
    credit_notes: [{ id: "cn1", invoice_id: "i1", customer_name: "Old Alpha Name", issue_date: "2026-12-06", total_amount: 5 }],
    order_costings: [{ id: "oc1", order_id: "o1", created_at: "2026-12-07T00:00:00Z", total_cost: 20 }],
    journal_entries: [{ id: "j1", reference_type: "invoice", reference_id: "i1", entry_date: "2026-12-01" },
      { id: "j2", reference_type: "invoice_reversal", reference_id: "i1", entry_date: "2026-12-09" },
      { id: "j3", reference_type: "manual", supplier_id: "s1", entry_date: "2026-12-09" }],
    journal_entry_lines: [{ journal_entry_id: "j1", debit: 100, credit: 0 }, { journal_entry_id: "j1", debit: 0, credit: 100 },
      { journal_entry_id: "j2", debit: 100, credit: 0 }, { journal_entry_id: "j3", debit: 25, credit: 0 }],
  }
}

test("party search matches partial names and available codes, case-insensitively", () => {
  const { parties } = buildPartyFinance(fixture())
  assert.equal(matchesFinanceParty(parties[0], "pHa wo"), true)
  assert.equal(matchesFinanceParty(parties[0], "s-00"), true)
  assert.equal(matchesFinanceParty(parties.find(p => p.id === "s1")!, "sup-01"), true)
  assert.equal(matchesFinanceParty(parties[0], "%"), false)
})

test("existing source links carry the party to payments, credits, costings and reversal journals", () => {
  const data = fixture()
  const before = structuredClone(data)
  const { entries } = buildPartyFinance(data)
  assert.deepEqual(data, before, "read model must never change source amounts or statuses")
  const customer = entries.filter(e => e.partyKey === "customer:c1")
  assert.deepEqual(new Set(customer.map(e => e.id)), new Set(["invoice:i1", "payment:p1", "credit_note:cn1", "order_costing:oc1", "journal_entry:j1", "journal_entry:j2"]))
  assert.equal(customer.find(e => e.id === "invoice:i1")?.calendarDate, "2026-12-20")
  assert.equal(customer.find(e => e.id === "payment:p1")?.calendarDate, "2026-12-03")
  assert.equal(customer.find(e => e.id === "journal_entry:j1")?.amount, 100, "journal amount is one side only")
  assert.deepEqual(summarizePartyEntries(customer), { count: 6, total: 425 })
  assert.deepEqual(new Set(entries.filter(e => e.partyKey === "supplier:s1").map(e => e.id)),
    new Set(["purchase_invoice:b1", "purchase_payment:pp1", "expense:e1", "journal_entry:j3"]))
})

test("legacy blank parties and parties with no activity remain valid empty states", () => {
  const { entries } = buildPartyFinance(fixture())
  const blank = entries.find(e => e.id === "expense:e2")!
  assert.equal(blank.party, "")
  assert.equal(blank.partyKey, null)
  assert.deepEqual(summarizePartyEntries(entries.filter(e => e.partyKey === "customer:c2")), { count: 0, total: 0 })
  assert.equal(financePartyKey("customer", null, ""), null)
})

test("customer and supplier names never merge; ambiguous legacy names are not assigned to a master", () => {
  const data = fixture()
  const { parties } = buildPartyFinance(data)
  assert.equal(resolveFinanceParty(parties, "customer", null, " alpha WORKS ")?.key, "customer:c1")
  assert.equal(resolveFinanceParty(parties, "supplier", null, "alpha works")?.key, "supplier:s1")
  data.customers.push({ id: "c3", name: "Alpha Works" })
  const ambiguous = buildPartyFinance(data).parties
  assert.equal(resolveFinanceParty(ambiguous, "customer", null, "Alpha Works")?.id, null)
  assert.equal(resolveFinanceParty(ambiguous, "customer", "c1", "Alpha Works")?.key, "customer:c1")
})

test("unmatched snapshot names remain searchable without creating another party master", () => {
  const data = fixture()
  data.purchase_invoices.push({ id: "legacy", supplier_name: "Historic Supplier", total_amount: 3, invoice_date: "2020-01-01" })
  const result = buildPartyFinance(data)
  const option = result.parties.find(p => p.name === "Historic Supplier")!
  assert.equal(option.id, null)
  assert.equal(matchesFinanceParty(option, "historic"), true)
  assert.equal(result.entries.filter(e => e.partyKey === option.key).length, 1)
})

test("normal and imported expenses accept omitted or cleared optional parties", () => {
  const expense = { category_id: "category", amount: 10, expense_date: "2026-12-14" }
  assert.equal(expenseSchema.safeParse(expense).success, true)
  assert.equal(expenseSchema.safeParse({ ...expense, customer_id: null, supplier_id: "" }).success, true)
  assert.equal(expenseImportDraftSchema.safeParse({ ...expense, target_type: "expense" }).success, true)
  assert.equal(expenseSchema.safeParse({ ...expense, supplier_id: "not-an-id" }).success, false)
})

test("party totals sum the displayed amounts in paise", () => {
  const { entries } = buildPartyFinance(fixture())
  assert.equal(summarizePartyEntries([{ ...entries[0], amount: 0.1 }, { ...entries[0], amount: 0.2 }]).total, 0.3)
})
