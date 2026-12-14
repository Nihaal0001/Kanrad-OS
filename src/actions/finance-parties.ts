"use server"

import { createClient } from "@/lib/supabase/server"
import { buildPartyFinance, masterParties, matchesFinanceParty, type FinancePartyData, type FinanceRow, type PartyKind } from "@/lib/finance-party"
import { logAudit } from "@/actions/audit"
import { revalidatePortalPath } from "@/lib/portal/revalidate"

async function client() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error("Not authenticated")
  return supabase
}

// Supabase caps a response at 1,000 rows. Read every page so party history and
// totals never silently omit older entries. Use the authenticated client (RLS),
// whose portalFetch selects public or cooker from the current request.
async function allRows(supabase: Awaited<ReturnType<typeof client>>, table: string, columns = "*",
  search?: { column: string; query: string }) {
  const rows: FinanceRow[] = []
  for (let offset = 0; ; offset += 1000) {
    let request = supabase.from(table).select(columns).order("id").range(offset, offset + 999)
    if (search) {
      const escaped = search.query.trim().replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")
      request = request.ilike(search.column, `%${escaped}%`)
    }
    const { data, error } = await request
    if (error) throw new Error(error.message)
    const page = (data ?? []) as unknown as FinanceRow[]
    rows.push(...page)
    if (page.length < 1000) return rows
  }
}

export async function searchFinanceParties(query: string, kind?: PartyKind, masterOnly = false) {
  const supabase = await client()
  const [customers, suppliers] = await Promise.all([
    kind === "supplier" ? [] : allRows(supabase, "customers"),
    kind === "customer" ? [] : allRows(supabase, "suppliers"),
  ])
  let parties = masterParties(customers, suppliers)
  if (!masterOnly && query.trim()) {
    const [invoices, bills, notes, orders, purchaseOrders] = await Promise.all([
      kind === "supplier" ? [] : allRows(supabase, "invoices", "id, customer_id, customer_name, order_id", { column: "customer_name", query }),
      kind === "customer" ? [] : allRows(supabase, "purchase_invoices", "id, supplier_name, purchase_order_id", { column: "supplier_name", query }),
      kind === "supplier" ? [] : allRows(supabase, "credit_notes", "id, customer_id, customer_name, order_id, invoice_id", { column: "customer_name", query }),
      kind === "supplier" ? [] : allRows(supabase, "orders", "id, customer_id"),
      kind === "customer" ? [] : allRows(supabase, "purchase_orders", "id, supplier_id"),
    ])
    parties = buildPartyFinance({ customers, suppliers, invoices, purchase_invoices: bills, credit_notes: notes,
      payments: [], purchase_payments: [], orders, purchase_orders: purchaseOrders, expenses: [], order_costings: [],
      journal_entries: [], journal_entry_lines: [] }).parties
  }
  return parties.filter(p => (!kind || p.kind === kind) && matchesFinanceParty(p, query))
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key)).slice(0, 30)
}

export async function getFinanceParty(key: string) {
  const supabase = await client()
  const [kind, id] = key.split(":")
  if (!["customer", "supplier"].includes(kind) || !/^[0-9a-f-]{36}$/i.test(id ?? "")) return null
  const { data, error } = await supabase.from(kind === "customer" ? "customers" : "suppliers")
    .select("*").eq("id", id).maybeSingle()
  if (error) throw new Error(error.message)
  return data ? masterParties(kind === "customer" ? [data] : [], kind === "supplier" ? [data] : [])[0] : null
}

export async function getPartyFinanceEntries(key: string) {
  const supabase = await client()
  const tables: (keyof FinancePartyData)[] = ["customers", "suppliers", "invoices", "purchase_invoices", "payments",
    "purchase_payments", "expenses", "credit_notes", "orders", "purchase_orders", "order_costings", "journal_entries", "journal_entry_lines"]
  const results = await Promise.all(tables.map(async table => [table, await allRows(supabase, table)] as const))
  const { entries } = buildPartyFinance(Object.fromEntries(results) as FinancePartyData)
  return entries.filter(entry => entry.partyKey === key)
}

/** Optional assignment for standalone journals; linked journals inherit their source. */
export async function setStandaloneJournalParty(id: string, key: string | null) {
  const supabase = await client()
  const { data: entry, error } = await supabase.from("journal_entries")
    .select("id, reference_type, reference_id").eq("id", id).single()
  if (error) return { error: error.message }
  if (entry.reference_id && entry.reference_type !== "manual") return { error: "This journal inherits its party from its source entry." }
  const party = key ? await getFinanceParty(key) : null
  if (key && !party) return { error: "Party not found" }
  const { error: updateError } = await supabase.from("journal_entries").update({
    customer_id: party?.kind === "customer" ? party.id : null,
    supplier_id: party?.kind === "supplier" ? party.id : null,
  }).eq("id", id).select("id").single()
  if (updateError) return { error: updateError.message }
  await logAudit({ entityType: "journal_entry", entityId: id, action: "updated", newValues: { party: key } })
  await revalidatePortalPath("/finance/journal")
  return { success: true }
}
