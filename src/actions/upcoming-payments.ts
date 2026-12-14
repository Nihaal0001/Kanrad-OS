"use server"

import { unstable_cache } from "@/lib/portal/cache"
import { createAdminClient } from "@/lib/supabase/admin"
import { masterParties, resolveFinanceParty, type FinanceRow } from "@/lib/finance-party"

export interface UpcomingPayment {
  id: string
  direction: "incoming" | "outgoing"
  party: string
  party_key?: string | null
  reference: string
  due_date: string
  amount: number
  status: string
  href: string
}

/** Payment schedule: customer invoices still to be collected + supplier bills still to be paid. */
export const getUpcomingPayments = unstable_cache(
  async (): Promise<UpcomingPayment[]> => {
    const supabase = createAdminClient()
    async function readMasters(table: "customers" | "suppliers") {
      const rows: FinanceRow[] = []
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase.from(table).select("id, name").order("id").range(offset, offset + 999)
        if (error) throw new Error(error.message)
        rows.push(...(data ?? []))
        if ((data?.length ?? 0) < 1000) return rows
      }
    }

    const [receivablesRes, payablesRes, customers, suppliers] = await Promise.all([
      supabase
        .from("invoices")
        .select("id, invoice_number, customer_id, customer_name, due_date, total_amount, amount_paid, status")
        .in("status", ["sent", "partially_paid", "overdue"])
        .not("due_date", "is", null)
        .order("due_date", { ascending: true })
        .limit(1000),
      supabase
        .from("purchase_invoices")
        .select("id, invoice_number, supplier_name, due_date, total_amount, amount_paid, status, purchase_order:purchase_orders(supplier_id)")
        .in("status", ["received", "partially_paid", "overdue"])
        .not("due_date", "is", null)
        .order("due_date", { ascending: true })
        .limit(1000),
      readMasters("customers"),
      readMasters("suppliers"),
    ])

    if (receivablesRes.error) throw new Error(receivablesRes.error.message)
    if (payablesRes.error) throw new Error(payablesRes.error.message)

    const round = (n: number) => Math.round(n * 100) / 100
    const parties = masterParties(customers, suppliers)

    const incoming: UpcomingPayment[] = (receivablesRes.data ?? [])
      .filter((inv) => (inv.total_amount ?? 0) - (inv.amount_paid ?? 0) > 0.01)
      .map((inv) => ({
        id: inv.id,
        direction: "incoming",
        party: resolveFinanceParty(parties, "customer", inv.customer_id, inv.customer_name ?? "")?.name ?? "",
        party_key: resolveFinanceParty(parties, "customer", inv.customer_id, inv.customer_name ?? "")?.key ?? null,
        reference: inv.invoice_number ?? "Invoice",
        due_date: inv.due_date as string,
        amount: round((inv.total_amount ?? 0) - (inv.amount_paid ?? 0)),
        status: inv.status,
        href: `/finance/invoices/${inv.id}`,
      }))

    const outgoing: UpcomingPayment[] = (payablesRes.data ?? [])
      .filter((inv) => (inv.total_amount ?? 0) - (inv.amount_paid ?? 0) > 0.01)
      .map((inv) => ({
        id: inv.id,
        direction: "outgoing",
        party: resolveFinanceParty(parties, "supplier", (Array.isArray(inv.purchase_order) ? inv.purchase_order[0] : inv.purchase_order)?.supplier_id, inv.supplier_name ?? "")?.name ?? "",
        party_key: resolveFinanceParty(parties, "supplier", (Array.isArray(inv.purchase_order) ? inv.purchase_order[0] : inv.purchase_order)?.supplier_id, inv.supplier_name ?? "")?.key ?? null,
        reference: inv.invoice_number || "Bill",
        due_date: inv.due_date as string,
        amount: round((inv.total_amount ?? 0) - (inv.amount_paid ?? 0)),
        status: inv.status,
        href: `/finance/purchases/${inv.id}`,
      }))

    return [...incoming, ...outgoing].sort((a, b) => a.due_date.localeCompare(b.due_date))
  },
  ["upcoming-payments"],
  {
    tags: ["finance", "invoices", "payments", "purchase_invoices"],
    revalidate: 60,
  }
)
