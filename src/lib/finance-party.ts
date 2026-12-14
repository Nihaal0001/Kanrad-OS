export type PartyKind = "customer" | "supplier"

export interface FinanceParty {
  key: string
  id: string | null
  kind: PartyKind
  name: string
  code: string | null
}

export interface PartyFinanceEntry {
  id: string
  date: string
  calendarDate: string
  type: string
  reference: string
  amount: number
  status: string
  direction: "incoming" | "outgoing"
  href: string
  partyKey: string | null
  party: string
}

export type FinanceRow = Record<string, unknown>
export type FinancePartyData = Record<
  "customers" | "suppliers" | "invoices" | "purchase_invoices" | "payments" |
  "purchase_payments" | "expenses" | "credit_notes" | "orders" |
  "purchase_orders" | "order_costings" | "journal_entries" | "journal_entry_lines",
  FinanceRow[]
>

const value = (row: FinanceRow | undefined, field: string) => String(row?.[field] ?? "")
const normalized = (name: string) => name.trim().toLocaleLowerCase("en-IN")

export function financePartyKey(kind: PartyKind, id?: string | null, name = "") {
  if (id) return `${kind}:${id}`
  return name.trim() ? `${kind}-name:${encodeURIComponent(normalized(name))}` : null
}

export function masterParties(customers: FinanceRow[], suppliers: FinanceRow[]): FinanceParty[] {
  return ([...customers.map(row => ({ row, kind: "customer" as const })),
    ...suppliers.map(row => ({ row, kind: "supplier" as const }))])
    .map(({ row, kind }) => ({
      key: financePartyKey(kind, value(row, "id"))!,
      id: value(row, "id"), kind, name: value(row, "name"),
      code: value(row, "code") || value(row, `${kind}_code`) || null,
    }))
}

/** Prefer stable links; only use a name when it identifies one party unambiguously. */
export function resolveFinanceParty(
  parties: FinanceParty[], kind: PartyKind, id?: string | null, name = ""
): FinanceParty | null {
  if (id) {
    const party = parties.find(p => p.kind === kind && p.id === id)
    if (party) return party
    // A missing/deleted master must not accidentally resolve to someone else.
    return { key: financePartyKey(kind, id)!, id, kind, name, code: null }
  }
  if (!name.trim()) return null
  const matches = parties.filter(p => p.id && p.kind === kind && normalized(p.name) === normalized(name))
  if (matches.length === 1) return matches[0]
  return { key: financePartyKey(kind, null, name)!, id: null, kind, name, code: null }
}

export function matchesFinanceParty(party: FinanceParty, query: string) {
  const term = normalized(query)
  return normalized(party.name).includes(term) || normalized(party.code ?? "").includes(term)
}

export function buildPartyFinance(data: FinancePartyData) {
  const parties = masterParties(data.customers, data.suppliers)
  const byId = (rows: FinanceRow[]) => new Map(rows.map(row => [value(row, "id"), row]))
  const orders = byId(data.orders)
  const purchaseOrders = byId(data.purchase_orders)
  const invoices = byId(data.invoices)
  const bills = byId(data.purchase_invoices)
  const journalAmounts = new Map<string, number>()
  for (const line of data.journal_entry_lines) {
    const id = value(line, "journal_entry_id")
    journalAmounts.set(id, (journalAmounts.get(id) ?? 0) + (Number(line.debit) || 0))
  }
  const linkedCustomer = (row: FinanceRow | undefined): FinanceParty | null => {
    if (!row) return null
    const order = orders.get(value(row, "order_id"))
    return resolveFinanceParty(parties, "customer", value(row, "customer_id") || value(order, "customer_id"), value(row, "customer_name"))
  }
  const linkedSupplier = (row: FinanceRow | undefined): FinanceParty | null => {
    if (!row) return null
    const po = purchaseOrders.get(value(row, "purchase_order_id"))
    return resolveFinanceParty(parties, "supplier", value(row, "supplier_id") || value(po, "supplier_id"), value(row, "supplier_name"))
  }
  const explicitParty = (row: FinanceRow) => value(row, "customer_id")
    ? resolveFinanceParty(parties, "customer", value(row, "customer_id"))
    : value(row, "supplier_id") ? resolveFinanceParty(parties, "supplier", value(row, "supplier_id")) : null
  const entries: PartyFinanceEntry[] = []
  const sourceParties = new Map<string, FinanceParty | null>()
  function add(row: FinanceRow, source: string, type: string, dateField: string, amountField: string,
    direction: PartyFinanceEntry["direction"], href: string, party: FinanceParty | null, reference: string) {
    if (party && !parties.some(p => p.key === party.key)) parties.push(party)
    sourceParties.set(`${source}:${value(row, "id")}`, party)
    const date = value(row, dateField).slice(0, 10)
    entries.push({ id: `${source}:${value(row, "id")}`, date, calendarDate: value(row, "due_date") || date,
      type, reference, amount: Number(row[amountField]) || 0, status: value(row, "status") || "recorded",
      direction, href, partyKey: party?.key ?? null, party: party?.name ?? "" })
  }
  for (const row of data.invoices) add(row, "invoice", "Sales invoice", "issue_date", "total_amount", "incoming",
    `/finance/invoices/${row.id}`, linkedCustomer(row), value(row, "invoice_number"))
  for (const row of data.purchase_invoices) add(row, "purchase_invoice", "Purchase bill", "invoice_date", "total_amount", "outgoing",
    `/finance/purchases/${row.id}`, linkedSupplier(row), value(row, "invoice_number"))
  for (const row of data.payments) add(row, "payment", "Customer payment", "payment_date", "amount", "incoming",
    `/finance/invoices/${row.invoice_id}`, linkedCustomer(invoices.get(value(row, "invoice_id"))), value(row, "reference"))
  for (const row of data.purchase_payments) add(row, "purchase_payment", "Supplier payment", "payment_date", "amount", "outgoing",
    `/finance/purchases/${row.purchase_invoice_id}`, linkedSupplier(bills.get(value(row, "purchase_invoice_id"))), value(row, "reference"))
  for (const row of data.expenses) add(row, "expense", "Expense", "expense_date", "amount", "outgoing",
    "/finance/expenses", explicitParty(row) ?? linkedCustomer(orders.get(value(row, "order_id"))), value(row, "description"))
  for (const row of data.credit_notes) add(row, "credit_note", "Credit note", "issue_date", "total_amount", "outgoing",
    `/finance/credit-notes/${row.id}`, value(row, "customer_id") ? linkedCustomer(row)
      : linkedCustomer(invoices.get(value(row, "invoice_id"))) ?? linkedCustomer(row), value(row, "credit_note_number"))
  for (const row of data.order_costings) add(row, "order_costing", "Order costing", "created_at", "total_cost", "outgoing",
    `/finance/costing/${row.order_id}`, linkedCustomer(orders.get(value(row, "order_id"))), value(orders.get(value(row, "order_id")), "order_number"))
  // Include journals as entries too, including reversals. Their debit side is the
  // amount shown, rather than debit + credit which would double each journal.
  for (const row of data.journal_entries) {
    const refType = value(row, "reference_type").replace(/_reversal$/, "")
    const party = sourceParties.get(`${refType}:${value(row, "reference_id")}`) ?? explicitParty(row)
    const amount = journalAmounts.get(value(row, "id")) ?? 0
    add({ ...row, amount }, "journal_entry", "Journal entry", "entry_date", "amount", "outgoing",
      "/finance/journal", party, value(row, "description"))
  }
  entries.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
  return { parties, entries }
}

export function summarizePartyEntries(entries: PartyFinanceEntry[]) {
  return { count: entries.length, total: entries.reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0) / 100 }
}
