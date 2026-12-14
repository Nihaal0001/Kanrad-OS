"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { unstable_cache } from "@/lib/portal/cache"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { addDaysISO } from "@/lib/payment-terms"
import {
  invoiceSchema,
  paymentSchema,
  costingSchema,
  type InvoiceFormData,
  type PaymentFormData,
  type CostingFormData,
} from "@/lib/validators/finance"
import { logAudit } from "@/actions/audit"
import { effectiveCostPerUnit } from "@/lib/costing"
import { getMaterialsForOrders } from "@/actions/inventory"
import { type WithRequestId } from "@/lib/idempotency"
import { isRequestId, requestKey } from "@/lib/request-key"

// ===== Invoices =====

export async function getInvoices(filters?: { status?: string }) {
  return unstable_cache(
    async () => {
      const supabase = createAdminClient()
      let query = supabase
        .from("invoices")
        .select("*")
        .order("created_at", { ascending: false })

      if (filters?.status) query = query.eq("status", filters.status)

      const { data, error } = await query
      if (error) throw new Error(error.message)
      return data ?? []
    },
    [`invoices-${filters?.status ?? "all"}`],
    { tags: ["invoices"], revalidate: 60 }
  )()
}

/** Outstanding customer invoices — money owed to Kanrad, grouped by the dispatch bill number. */
export const getReceivables = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data: invoices, error } = await supabase
      .from("invoices")
      .select("*")
      .in("status", ["sent", "partially_paid", "overdue"])
      .order("due_date", { ascending: true, nullsFirst: false })

    if (error) throw new Error(error.message)

    const outstanding = (invoices ?? []).filter((inv) => inv.total_amount - inv.amount_paid > 0.01)

    return outstanding.map((inv) => ({
      ...inv,
      amount_due: Math.round((inv.total_amount - inv.amount_paid) * 100) / 100,
    }))
  },
  ["receivables"],
  { tags: ["invoices"], revalidate: 60 }
)

export async function getInvoice(id: string) {
  return unstable_cache(
    async () => {
      const supabase = createAdminClient()
      const { data, error } = await supabase
        .from("invoices")
        .select(`
          *,
          order:orders(id, order_number, product_variant),
          invoice_items(*)
        `)
        .eq("id", id)
        .single()

      if (error) throw new Error(error.message)

      return {
        ...data,
        order: Array.isArray(data.order) ? data.order[0] ?? null : data.order,
        invoice_items: (data.invoice_items ?? []).sort(
          (a: { created_at: string }, b: { created_at: string }) =>
            a.created_at.localeCompare(b.created_at)
        ),
      }
    },
    [`invoice-${id}`],
    { tags: ["invoices"], revalidate: 60 }
  )()
}

export async function createInvoice(formData: InvoiceFormData & WithRequestId) {
  const { request_id, ...rest } = formData
  return createInvoiceImpl(rest as InvoiceFormData, request_id)
}

/** Invoice + line items + idempotency record are written by ONE database function (one transaction):
 *  a crash can never leave a saved invoice without its claim, or a claim without the invoice. */
async function createInvoiceImpl(formData: InvoiceFormData, requestId?: string): Promise<Created<{ id: string; invoice_number: string }>> {
  const validated = invoiceSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  // No due date typed → issue date + the order's payment terms
  let dueDate = validated.due_date || null
  if (!dueDate && validated.order_id) {
    const { data: ord } = await supabase
      .from("orders")
      .select("payment_terms")
      .eq("id", validated.order_id)
      .maybeSingle()
    if (ord?.payment_terms != null) dueDate = addDaysISO(validated.issue_date, ord.payment_terms)
  }

  const { data: out, error } = await supabase.rpc("create_invoice_atomic", {
    p_key: isRequestId(requestId) ? requestKey(user.id, "createInvoice", requestId) : null,
    p_invoice: {
      order_id: validated.order_id || null,
      customer_id: validated.customer_id || null,
      customer_name: validated.customer_name,
      customer_address: validated.customer_address || null,
      customer_gst: validated.customer_gst || null,
      tax_rate: validated.tax_rate,
      place_of_supply: validated.place_of_supply || null,
      reverse_charge: validated.reverse_charge ?? false,
      is_igst: validated.is_igst ?? false,
      issue_date: validated.issue_date,
      due_date: dueDate,
      notes: validated.notes || null,
    },
    p_items: validated.items.map((item) => ({
      description: item.description, quantity: item.quantity, unit_price: item.unit_price, hsn_code: item.hsn_code || null,
    })),
  })
  if (error) return { error: friendlyInvoiceError(error) }
  const result = out as { data: { id: string; invoice_number: string }; alreadySaved?: boolean }

  revalidateTag("invoices", {})
  revalidateTag("orders", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/invoices")
  if (!result.alreadySaved) await logAudit({ entityType: "invoice", entityId: result.data.id, entityLabel: result.data.invoice_number, action: "created" })
  return { data: result.data, alreadySaved: result.alreadySaved }
}

type Created<T> = { data: T; alreadySaved?: boolean; error?: undefined } | { error: string; data?: undefined; alreadySaved?: undefined }

/** The database raises plain-language messages (P0001) for business-rule refusals; pass those through. */
function friendlyInvoiceError(error: { code?: string; message: string }) {
  return error.code === "P0001" ? error.message : "Could not update the invoice. Please try again."
}

export async function canReverseInvoice(): Promise<boolean> {
  const supabase = await createClient()
  const { data } = await supabase.rpc("can_reverse_invoice")
  return data === true
}

export async function reverseInvoice(id: string, reason: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data, error } = await supabase.rpc("reverse_invoice", { p_invoice_id: id, p_reason: reason })
  if (error) return { error: friendlyInvoiceError(error) }

  revalidateTag("finance", {})
  revalidateTag("invoices", {})
  for (const path of ["/finance/invoices", `/finance/invoices/${id}`, "/finance/receivables", "/finance/journal", "/finance/ledger", "/finance/trial-balance", "/finance/reports", "/finance", "/"]) revalidatePath(path)
  await logAudit({ entityType: "invoice", entityId: id, action: "reversed", newValues: { reason } })
  return { success: true as const, invoiceNumber: (data as { invoice_number?: string } | null)?.invoice_number }
}

const VALID_INVOICE_STATUSES = ["draft", "sent", "paid", "partially_paid", "overdue", "cancelled"] as const

export async function updateInvoiceStatus(id: string, status: string) {
  if (!VALID_INVOICE_STATUSES.includes(status as typeof VALID_INVOICE_STATUSES[number])) {
    return { error: "Invalid status" }
  }

  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase
    .from("invoices")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)

  if (error) return { error: friendlyInvoiceError(error) }

  revalidateTag("finance", {})
  revalidatePath("/finance/invoices")
  revalidatePath(`/finance/invoices/${id}`)
  await logAudit({ entityType: "invoice", entityId: id, action: "status_changed", newValues: { status } })
  return { success: true }
}

export async function deleteInvoice(id: string) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: invoice, error: invoiceError } = await supabase
    .from("invoices")
    .select("id, status")
    .eq("id", id)
    .single()

  if (invoiceError || !invoice) return { error: invoiceError?.message ?? "Invoice not found" }

  if (invoice.status !== "draft") {
    return { error: "A posted invoice cannot be deleted. Use Reverse invoice (reason required) so the record and its audit trail are kept." }
  }

  if (invoice.status === "paid") {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("auth_id", user.id)
      .maybeSingle()

    if (profileError) return { error: profileError.message }
    if (profile?.role !== "admin") {
      return { error: "Only the owner can delete a paid invoice" }
    }
  }

  const { data: payments, error: paymentsError } = await supabase
    .from("payments")
    .select("id")
    .eq("invoice_id", id)

  if (paymentsError) return { error: paymentsError.message }

  const paymentIds = (payments ?? []).map((payment) => payment.id)

  if (paymentIds.length > 0) {
    const { error: paymentJournalError } = await supabase
      .from("journal_entries")
      .delete()
      .eq("reference_type", "payment")
      .in("reference_id", paymentIds)

    if (paymentJournalError) return { error: paymentJournalError.message }
  }

  const { error: invoiceJournalError } = await supabase
    .from("journal_entries")
    .delete()
    .eq("reference_type", "invoice")
    .eq("reference_id", id)

  if (invoiceJournalError) return { error: invoiceJournalError.message }

  const { error } = await supabase.from("invoices").delete().eq("id", id)
  if (error) return { error: error.message }

  revalidateTag("finance", {})
  revalidatePath("/finance/invoices")
  revalidatePath("/finance/payments")
  revalidatePath("/finance/cash-flow")
  revalidatePath("/finance/journal")
  revalidatePath("/finance/ledger")
  revalidatePath("/finance/trial-balance")
  revalidatePath("/finance/reports")
  revalidatePath("/finance/bank-recon")
  revalidatePath("/finance")
  await logAudit({ entityType: "invoice", entityId: id, action: "deleted" })
  return { success: true }
}

// Helper for invoice creation: fetch order + customer info
export async function getOrderForInvoice(orderId: string) {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from("orders")
    .select(`
      id, order_number, product_variant,
      customer:customers(id, name, address, gstin),
      order_items(id, product_variant, size, color, quantity, unit_price)
    `)
    .eq("id", orderId)
    .single()

  if (error) return null

  const customer = Array.isArray(data.customer) ? data.customer[0] ?? null : data.customer
  return {
    ...data,
    customer: customer
      ? {
          id: customer.id,
          name: customer.name,
          address: customer.address ?? null,
          gst_number: customer.gstin ?? null,
        }
      : null,
    order_items: data.order_items ?? [],
  }
}

// Helper: fetch all orderable (completed/dispatched) orders for invoice creation
export const getOrdersForInvoice = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("orders")
      .select("id, order_number, product_variant, status, customer:customers(id, name)")
      .in("status", ["completed", "dispatched"])
      .order("created_at", { ascending: false })

    if (error) return []

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((o: any) => ({
      ...o,
      customer: (() => {
        const customer = Array.isArray(o.customer) ? o.customer[0] ?? null : o.customer
        if (!customer) return null
        return { id: customer.id, name: customer.name }
      })(),
    }))
  },
  ["orders-for-invoice"],
  { tags: ["orders"], revalidate: 60 }
)

// ===== Payments =====

export const getPayments = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("payments")
      .select(`
        *,
        invoice:invoices(id, invoice_number, customer_name, total_amount)
      `)
      .order("payment_date", { ascending: false })

    if (error) throw new Error(error.message)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((p: any) => ({
      ...p,
      invoice: Array.isArray(p.invoice) ? p.invoice[0] ?? null : p.invoice,
    }))
  },
  ["payments"],
  { tags: ["payments"], revalidate: 60 }
)

export async function createPayment(formData: PaymentFormData & WithRequestId) {
  const { request_id, ...rest } = formData
  return createPaymentImpl(rest as PaymentFormData, request_id)
}

/** Payment + idempotency record in one database transaction; the invoice row is locked while the balance is checked,
 *  so two payments racing for the same balance cannot both succeed. */
async function createPaymentImpl(formData: PaymentFormData, requestId?: string): Promise<Created<{ id: string }>> {
  const parsed = paymentSchema.safeParse(formData)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid payment" }
  const validated = parsed.data
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: out, error } = await supabase.rpc("create_payment_atomic", {
    p_key: isRequestId(requestId) ? requestKey(user.id, "createPayment", requestId) : null,
    p_payment: {
      invoice_id: validated.invoice_id,
      amount: validated.amount,
      method: validated.method,
      reference: validated.reference || null,
      payment_date: validated.payment_date,
      notes: validated.notes || null,
    },
  })
  if (error) return { error: friendlyInvoiceError(error) }
  const result = out as { data: { id: string }; alreadySaved?: boolean }

  revalidateTag("payments", {})
  revalidateTag("invoices", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/payments")
  revalidatePath("/finance/invoices")
  revalidatePath("/finance/receivables")
  revalidatePath("/finance/cash-flow")
  revalidatePath("/finance")
  revalidatePath("/history")
  if (!result.alreadySaved) await logAudit({ entityType: "payment", entityId: result.data.id, action: "created", newValues: { amount: validated.amount, method: validated.method, invoice_id: validated.invoice_id } })
  return { data: result.data, alreadySaved: result.alreadySaved }
}

export async function deletePayment(id: string) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase.from("payments").delete().eq("id", id)
  if (error) return { error: error.message }

  revalidateTag("payments", {})
  revalidateTag("invoices", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/payments")
  revalidatePath("/finance/invoices")
  revalidatePath("/finance/cash-flow")
  revalidatePath("/finance")
  return { success: true }
}

// ===== Order Costing =====

export const getOrderCostings = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("order_costings")
      .select(`
        *,
        order:orders(id, order_number, product_variant, total_quantity)
      `)
      .order("created_at", { ascending: false })

    if (error) throw new Error(error.message)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((c: any) => ({
      ...c,
      order: Array.isArray(c.order) ? c.order[0] ?? null : c.order,
    }))
  },
  ["order-costings"],
  { tags: ["order_costings"], revalidate: 60 }
)

/** Lightweight check used to gate the draft → confirmed transition (costing must be done first).
 *  Uses the admin client because order_costings' RLS is finance/admin-only —
 *  this only needs a yes/no existence answer, not the actual cost figures. */
export async function hasOrderCosting(orderId: string): Promise<boolean> {
  const admin = createAdminClient()
  const { data } = await admin
    .from("order_costings")
    .select("id")
    .eq("order_id", orderId)
    .maybeSingle()
  return !!data
}

export async function getOrderCosting(orderId: string) {
  const supabase = await createClient()

  // Fetch existing costing (if any)
  const { data: costing } = await supabase
    .from("order_costings")
    .select("*")
    .eq("order_id", orderId)
    .single()

  // Fetch order + customer
  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select(`
      id, order_number, product_variant, total_quantity, status,
      customer:customers(id, name)
    `)
    .eq("id", orderId)
    .single()

  if (orderErr) throw new Error(orderErr.message)

  // Order-specific PO price: if a PO has been raised for this order (e.g. via
  // the Material Shortage flow), its item price takes priority for that
  // material over the material's general effective price — the order should
  // cost against what was actually ordered for it, once it's been ordered.
  const { data: poLinks } = await supabase
    .from("purchase_order_orders")
    .select("purchase_order_id")
    .eq("order_id", orderId)
  const poIds = (poLinks ?? []).map((l) => l.purchase_order_id)

  const orderPoPrices = new Map<string, number>()
  const orderPlatePrices = new Map<string, number | null>()
  if (poIds.length > 0) {
    const { data: poItems } = await supabase
      .from("purchase_order_items")
      .select("material_id, unit_price, ib_plate_price, created_at")
      .in("purchase_order_id", poIds)
      .order("created_at", { ascending: true })
    for (const i of poItems ?? []) {
      if (!i.material_id) continue
      orderPoPrices.set(i.material_id, i.unit_price) // last (most recent) wins
      orderPlatePrices.set(i.material_id, i.ib_plate_price ?? null)
    }
  }

  // Material cost from the product's BOM × quantity ordered, priced per
  // material at this order's own PO price where one exists, else the
  // material's current planning price. Once a costing has been saved, keep
  // its existing average-cost fallback instead of applying a later master price.
  const bomMaterials = await getMaterialsForOrders([orderId])
  const materialBreakdown = bomMaterials.map((m) => {
    const unitPrice = orderPoPrices.get(m.id) ?? (costing ? m.cost_per_unit ?? 0 : effectiveCostPerUnit(m))
    const isOrderPrice = orderPoPrices.has(m.id)
    return {
      id: m.id,
      name: m.name,
      unit: m.unit,
      quantity: m.requiredQty,
      quantity_exact: m.requiredQtyExact ?? m.requiredQty,
      unit_price: unitPrice,
      is_order_price: isOrderPrice,
      circle_type: m.circle_type ?? null,
      weight_kg: m.weight_kg ?? null,
      diameter_mm: m.diameter_mm ?? null,
      thickness_mm: m.thickness_mm ?? null,
      ib_plate_price: orderPlatePrices.get(m.id) ?? null,
      line_cost: Math.round(m.requiredQty * unitPrice * 100) / 100,
    }
  })

  const normalizedOrder = {
    ...order,
    customer: Array.isArray(order.customer) ? order.customer[0] ?? null : order.customer,
  }

  const computedMaterialCost = materialBreakdown.reduce((sum, m) => sum + m.line_cost, 0)
  const manualMaterialCost = computedMaterialCost

  // Fetch revenue from paid/sent invoices for this order
  const { data: invoices } = await supabase
    .from("invoices")
    .select("total_amount, amount_paid, status")
    .eq("order_id", orderId)
    .in("status", ["sent", "paid", "partially_paid", "overdue"])

  const totalRevenue = (invoices ?? []).reduce(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (sum: number, inv: any) => sum + (inv.total_amount ?? 0),
    0
  )
  const totalReceived = (invoices ?? []).reduce(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (sum: number, inv: any) => sum + (inv.amount_paid ?? 0),
    0
  )

  return {
    order: normalizedOrder,
    costing,
    computedMaterialCost,
    totalRevenue,
    totalReceived,
    manualMaterialCost,
    materialBreakdown,
  }
}

// ===== Invoice Export =====

export async function getInvoicesForExport() {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("invoices")
    .select(`*, invoice_items(*)`)
    .order("issue_date", { ascending: false })

  if (error) throw new Error(error.message)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const invoices = (data ?? []).map((inv: any) => {
    const cgstPct = !inv.is_igst && inv.tax_rate > 0 ? inv.tax_rate / 2 : 0
    const sgstPct = !inv.is_igst && inv.tax_rate > 0 ? inv.tax_rate / 2 : 0
    const igstPct = inv.is_igst ? inv.tax_rate : 0

    return {
      "Invoice #": inv.invoice_number,
      Customer: inv.customer_name,
      "Customer GST": inv.customer_gst ?? "",
      "Issue Date": inv.issue_date ?? "",
      "Due Date": inv.due_date ?? "",
      Subtotal: inv.subtotal ?? 0,
      CGST: inv.cgst_amount ?? 0,
      "CGST %": cgstPct > 0 ? `${cgstPct}%` : "",
      SGST: inv.sgst_amount ?? 0,
      "SGST %": sgstPct > 0 ? `${sgstPct}%` : "",
      IGST: inv.igst_amount ?? 0,
      "IGST %": igstPct > 0 ? `${igstPct}%` : "",
      "Tax (Total)": inv.tax_amount ?? 0,
      Total: inv.total_amount ?? 0,
      "Amount Paid": inv.amount_paid ?? 0,
      Outstanding: (inv.total_amount ?? 0) - (inv.amount_paid ?? 0),
      Currency: "INR",
      Notes: inv.notes ?? "",
      "Created Date": inv.created_at ? inv.created_at.split("T")[0] : "",
      Status: inv.status,
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lineItems = (data ?? []).flatMap((inv: any) =>
    (inv.invoice_items ?? []).map((item: {
      description: string
      quantity: number
      unit_price: number
      amount: number
    }) => ({
      "Invoice #": inv.invoice_number,
      Customer: inv.customer_name,
      Description: item.description,
      Quantity: item.quantity,
      "Unit Price": item.unit_price,
      Amount: item.amount,
    }))
  )

  // Total row for invoices sheet
  const sum = (key: string) => invoices.reduce((s, r) => s + (Number((r as Record<string, unknown>)[key]) || 0), 0)
  const invoicesTotalRow: Record<string, unknown> = {
    "Invoice #": "TOTAL",
    Customer: "", "Customer GST": "", "Issue Date": "", "Due Date": "",
    Subtotal: sum("Subtotal"),
    CGST: sum("CGST"), "CGST %": "",
    SGST: sum("SGST"), "SGST %": "",
    IGST: sum("IGST"), "IGST %": "",
    "Tax (Total)": sum("Tax (Total)"),
    Total: sum("Total"),
    "Amount Paid": sum("Amount Paid"),
    Outstanding: sum("Outstanding"),
    Currency: "", Notes: "", "Created Date": "", Status: "",
  }

  // Total row for line items sheet
  const lineItemsTotalRow: Record<string, unknown> = {
    "Invoice #": "TOTAL", Customer: "", Description: "",
    Quantity: lineItems.reduce((s, r) => s + (Number(r.Quantity) || 0), 0),
    "Unit Price": "",
    Amount: lineItems.reduce((s, r) => s + (Number(r.Amount) || 0), 0),
  }

  return {
    invoices: [...invoices, invoicesTotalRow],
    lineItems: [...lineItems, lineItemsTotalRow],
  }
}

export async function upsertOrderCosting(orderId: string, formData: CostingFormData) {
  const validated = costingSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data, error } = await supabase
    .from("order_costings")
    .upsert(
      {
        order_id: orderId,
        material_cost: validated.material_cost,
        labor_cost: validated.labor_cost,
        overhead_cost: validated.overhead_cost,
        other_cost: validated.other_cost,
        notes: validated.notes || null,
      },
      { onConflict: "order_id" }
    )
    .select()
    .single()

  if (error) return { error: error.message }

  revalidateTag("order_costings", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/costing")
  revalidatePath(`/finance/costing/${orderId}`)
  revalidatePath(`/orders/${orderId}`)
  return { data }
}
