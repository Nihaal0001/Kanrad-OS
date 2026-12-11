"use server"

import { billDueDateFromToday } from "@/lib/payment-terms"
import { revalidatePath, revalidateTag } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { logAudit } from "@/actions/audit"
import {
  purchaseInvoiceSchema,
  purchasePaymentSchema,
  type PurchaseInvoiceFormData,
  type PurchasePaymentFormData,
} from "@/lib/validators/purchase-invoices"
import { withRequestId, type WithRequestId } from "@/lib/idempotency"

const VALID_PURCHASE_INVOICE_STATUSES = [
  "draft", "received", "paid", "partially_paid", "overdue", "cancelled",
] as const

async function validateLinkedPurchaseOrder(
  supabase: Awaited<ReturnType<typeof createClient>>,
  purchaseOrderId: string
) {
  const { data: purchaseOrder, error } = await supabase
    .from("purchase_orders")
    .select("id, approval_status, supplier_id, payment_terms")
    .eq("id", purchaseOrderId)
    .maybeSingle()

  if (error) {
    return { error: error.message }
  }

  if (!purchaseOrder) {
    return { error: "Linked purchase order was not found" }
  }

  if (purchaseOrder.approval_status !== "approved") {
    return { error: "Only approved purchase orders can be linked to a purchase invoice" }
  }

  return { data: purchaseOrder }
}

// ===== Purchase Invoices =====

export async function getPurchaseInvoices(filters?: { status?: string }) {
  const supabase = await createClient()
  let query = supabase
    .from("purchase_invoices")
    .select("*")
    .order("created_at", { ascending: false })

  if (filters?.status) {
    query = query.eq("status", filters.status)
  }

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data ?? []
}

/** Outstanding purchase invoices — money Kanrad owes suppliers, with the PO reference. */
export async function getPayables() {
  const supabase = await createClient()
  const { data: invoices, error } = await supabase
    .from("purchase_invoices")
    .select("*, purchase_order:purchase_orders(po_number)")
    .in("status", ["received", "partially_paid", "overdue"])
    .order("due_date", { ascending: true, nullsFirst: false })

  if (error) throw new Error(error.message)

  const outstanding = (invoices ?? [])
    .filter((inv) => inv.total_amount - inv.amount_paid > 0.01)
    .map((inv) => {
      const po = Array.isArray(inv.purchase_order) ? inv.purchase_order[0] ?? null : inv.purchase_order
      return {
        ...inv,
        amount_due: Math.round((inv.total_amount - inv.amount_paid) * 100) / 100,
        po_number: po?.po_number ?? null,
      }
    })

  // Attach the supplier bill numbers entered while receiving stock against the
  // linked PO, so a payable is traceable to a bill even if invoice_number was
  // left blank on the (separately-entered) purchase invoice itself.
  const poIds = [...new Set(outstanding.map((o) => o.purchase_order_id).filter(Boolean))] as string[]
  const billNosByPo = new Map<string, string[]>()
  if (poIds.length > 0) {
    const { data: items } = await supabase
      .from("purchase_order_items")
      .select("id, purchase_order_id")
      .in("purchase_order_id", poIds)
    const itemIds = (items ?? []).map((i) => i.id)
    const itemToPo = new Map((items ?? []).map((i) => [i.id, i.purchase_order_id]))

    if (itemIds.length > 0) {
      const { data: receipts } = await supabase
        .from("purchase_order_receipts")
        .select("purchase_order_item_id, bill_no")
        .in("purchase_order_item_id", itemIds)
        .not("bill_no", "is", null)

      for (const r of receipts ?? []) {
        const poId = itemToPo.get(r.purchase_order_item_id)
        if (!poId || !r.bill_no) continue
        const list = billNosByPo.get(poId) ?? []
        if (!list.includes(r.bill_no)) list.push(r.bill_no)
        billNosByPo.set(poId, list)
      }
    }
  }

  return outstanding.map((o) => ({
    ...o,
    received_bill_nos: o.purchase_order_id ? billNosByPo.get(o.purchase_order_id) ?? [] : [],
  }))
}

export async function getPurchaseInvoice(id: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("purchase_invoices")
    .select(`
      *,
      purchase_invoice_items(*),
      purchase_payments(*)
    `)
    .eq("id", id)
    .single()

  if (error) throw new Error(error.message)

  // If linked to a PO, fetch PO + items for matching
  let linkedPO = null
  if (data.purchase_order_id) {
    const { data: po } = await supabase
      .from("purchase_orders")
      .select(`*, purchase_order_items(*)`)
      .eq("id", data.purchase_order_id)
      .single()
    if (po) {
      linkedPO = {
        ...po,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        purchase_order_items: (po.purchase_order_items ?? []).sort((a: any, b: any) => a.created_at.localeCompare(b.created_at)),
      }
    }
  }

  return {
    ...data,
    linked_po: linkedPO,
    purchase_invoice_items: (data.purchase_invoice_items ?? []).sort(
      (a: { created_at: string }, b: { created_at: string }) =>
        a.created_at.localeCompare(b.created_at)
    ),
    purchase_payments: (data.purchase_payments ?? []).sort(
      (a: { created_at: string }, b: { created_at: string }) =>
        b.created_at.localeCompare(a.created_at)
    ),
  }
}

export async function createPurchaseInvoice(formData: PurchaseInvoiceFormData & WithRequestId) {
  return withRequestId("createPurchaseInvoice", formData, (formData) => createPurchaseInvoiceImpl(formData as PurchaseInvoiceFormData))
}

async function createPurchaseInvoiceImpl(formData: PurchaseInvoiceFormData) {
  const validated = purchaseInvoiceSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  let paymentTerms: number | null = null
  let linkedPoItems: Array<{ ib_plate_price: number | null; circle_type: string | null }> = []
  if (validated.purchase_order_id) {
    const poCheck = await validateLinkedPurchaseOrder(supabase, validated.purchase_order_id)
    if ("error" in poCheck && poCheck.error) return { error: poCheck.error }
    if ("data" in poCheck && poCheck.data) paymentTerms = poCheck.data.payment_terms

    const { data: poItems, error: poItemsError } = await supabase
      .from("purchase_order_items")
      .select("ib_plate_price, material:materials(circle_type)")
      .eq("purchase_order_id", validated.purchase_order_id)
      .order("created_at", { ascending: true })
    if (poItemsError) return { error: poItemsError.message }
    linkedPoItems = (poItems ?? []).map((row) => {
      const material = Array.isArray(row.material) ? row.material[0] : row.material
      return { ib_plate_price: row.ib_plate_price, circle_type: material?.circle_type ?? null }
    })
  }

  // Due on the day the bill is entered here + the PO's payment terms (45 with no PO).
  // Also enforced by a DB trigger.
  const dueDate = billDueDateFromToday(paymentTerms)

  const { data: invoice, error: invErr } = await supabase
    .from("purchase_invoices")
    .insert({
      purchase_order_id: validated.purchase_order_id || null,
      supplier_name: validated.supplier_name,
      supplier_gst: validated.supplier_gst || null,
      invoice_number: validated.invoice_number || null,
      tax_rate: validated.tax_rate,
      place_of_supply: validated.place_of_supply || null,
      is_igst: validated.is_igst ?? false,
      invoice_date: validated.invoice_date,
      due_date: dueDate,
      notes: validated.notes || null,
    })
    .select()
    .single()

  if (invErr) return { error: invErr.message }

  const items = validated.items.map((item, index) => {
    const linkedPoItem = linkedPoItems[index]
    const isIbCircle = linkedPoItem ? linkedPoItem.circle_type === "ib" : item.is_ib_circle ?? false
    return {
      purchase_invoice_id: invoice.id,
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unit_price,
      hsn_code: item.hsn_code || null,
      is_ib_circle: isIbCircle,
      ib_plate_price: isIbCircle ? linkedPoItem?.ib_plate_price ?? item.ib_plate_price ?? null : null,
    }
  })

  const { error: itemsErr } = await supabase
    .from("purchase_invoice_items")
    .insert(items)

  if (itemsErr) return { error: itemsErr.message }

  revalidateTag("finance", {})
  revalidatePath("/finance/purchases")
  await logAudit({
    entityType: "purchase_invoice",
    entityId: invoice.id,
    entityLabel: validated.invoice_number || validated.supplier_name,
    action: "created",
    newValues: {
      purchase_order_id: validated.purchase_order_id || null,
      supplier_name: validated.supplier_name,
      invoice_number: validated.invoice_number || null,
      invoice_date: validated.invoice_date,
      tax_rate: validated.tax_rate,
      item_count: validated.items.length,
    },
  })
  return { data: invoice }
}

export async function createImportedPurchaseInvoice(
  formData: PurchaseInvoiceFormData & {
    document_path?: string
    document_url?: string
  }
) {
  const validated = purchaseInvoiceSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  let paymentTerms: number | null = null
  if (validated.purchase_order_id) {
    const poCheck = await validateLinkedPurchaseOrder(supabase, validated.purchase_order_id)
    if ("error" in poCheck && poCheck.error) return { error: poCheck.error }
    if ("data" in poCheck && poCheck.data) paymentTerms = poCheck.data.payment_terms
  }

  const { data: invoice, error: invErr } = await supabase
    .from("purchase_invoices")
    .insert({
      purchase_order_id: validated.purchase_order_id || null,
      supplier_name: validated.supplier_name,
      supplier_gst: validated.supplier_gst || null,
      invoice_number: validated.invoice_number || null,
      tax_rate: validated.tax_rate,
      place_of_supply: validated.place_of_supply || null,
      is_igst: validated.is_igst ?? false,
      invoice_date: validated.invoice_date,
      due_date: billDueDateFromToday(paymentTerms),
      notes: validated.notes || null,
      document_path: formData.document_path || null,
      document_url: formData.document_url || null,
    })
    .select()
    .single()

  if (invErr) return { error: invErr.message }

  const items = validated.items.map((item) => ({
    purchase_invoice_id: invoice.id,
    description: item.description,
    quantity: item.quantity,
    unit_price: item.unit_price,
    hsn_code: item.hsn_code || null,
  }))

  const { error: itemsErr } = await supabase
    .from("purchase_invoice_items")
    .insert(items)

  if (itemsErr) return { error: itemsErr.message }

  revalidateTag("finance", {})
  revalidatePath("/finance/purchases")
  await logAudit({
    entityType: "purchase_invoice",
    entityId: invoice.id,
    entityLabel: validated.invoice_number || validated.supplier_name,
    action: "created",
    newValues: {
      purchase_order_id: validated.purchase_order_id || null,
      supplier_name: validated.supplier_name,
      invoice_number: validated.invoice_number || null,
      invoice_date: validated.invoice_date,
      tax_rate: validated.tax_rate,
      item_count: validated.items.length,
      imported: true,
    },
  })
  return { data: invoice }
}

export async function updatePurchaseInvoiceStatus(id: string, status: string) {
  if (!VALID_PURCHASE_INVOICE_STATUSES.includes(
    status as typeof VALID_PURCHASE_INVOICE_STATUSES[number]
  )) {
    return { error: "Invalid status" }
  }

  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase
    .from("purchase_invoices")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id)

  if (error) return { error: friendlyBillError(error) }

  revalidateTag("finance", {})
  revalidatePath("/finance/purchases")
  revalidatePath(`/finance/purchases/${id}`)
  await logAudit({ entityType: "purchase_invoice", entityId: id, action: "status_changed", newValues: { status } })
  return { success: true }
}

/** The database raises plain-language messages (P0001) for business-rule refusals; pass those through. */
function friendlyBillError(error: { code?: string; message: string }) {
  return error.code === "P0001" ? error.message : "Could not update the purchase bill. Please try again."
}

export async function canReversePayable(): Promise<boolean> {
  const supabase = await createClient()
  const { data } = await supabase.rpc("can_reverse_payable")
  return data === true
}

/** How much stock the bill's purchase order received. Reversing the bill never changes this stock. */
export async function getPurchaseBillStockInfo(id: string): Promise<{ receiptCount: number; receivedQuantity: number }> {
  const supabase = await createClient()
  const { data } = await supabase.rpc("purchase_bill_stock_info", { p_bill_id: id })
  const info = (data ?? {}) as { receipt_count?: number; received_quantity?: number }
  return { receiptCount: Number(info.receipt_count ?? 0), receivedQuantity: Number(info.received_quantity ?? 0) }
}

/** Option 1: accounting-only reversal. Stock is left exactly as it is. */
export async function reversePurchaseInvoice(id: string, reason: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data, error } = await supabase.rpc("reverse_purchase_invoice", { p_bill_id: id, p_reason: reason })
  if (error) return { error: friendlyBillError(error) }

  revalidateTag("purchase_invoices", {})
  revalidateTag("finance", {})
  for (const path of ["/finance/purchases", `/finance/purchases/${id}`, "/finance/payables", "/finance/journal", "/finance/ledger", "/finance/trial-balance", "/finance/reports", "/finance/cash-flow", "/finance", "/"]) revalidatePath(path)
  await logAudit({ entityType: "purchase_invoice", entityId: id, action: "reversed", newValues: { reason, stock_unchanged: true } })
  return { success: true as const, invoiceNumber: (data as { invoice_number?: string } | null)?.invoice_number }
}

export async function deletePurchaseInvoice(id: string) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: invoice, error: invoiceError } = await supabase
    .from("purchase_invoices")
    .select("id, status")
    .eq("id", id)
    .single()

  if (invoiceError || !invoice) return { error: invoiceError?.message ?? "Purchase invoice not found" }

  if (invoice.status === "paid") {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("auth_id", user.id)
      .maybeSingle()

    if (profileError) return { error: profileError.message }
    if (profile?.role !== "admin") {
      return { error: "Only the owner can delete a paid purchase invoice" }
    }
  }

  const { data: payments, error: paymentsError } = await supabase
    .from("purchase_payments")
    .select("id")
    .eq("purchase_invoice_id", id)

  if (paymentsError) return { error: paymentsError.message }

  const paymentIds = (payments ?? []).map((payment) => payment.id)

  if (paymentIds.length > 0) {
    const { error: paymentJournalError } = await supabase
      .from("journal_entries")
      .delete()
      .eq("reference_type", "purchase_payment")
      .in("reference_id", paymentIds)

    if (paymentJournalError) return { error: paymentJournalError.message }
  }

  const { error: invoiceJournalError } = await supabase
    .from("journal_entries")
    .delete()
    .eq("reference_type", "purchase_invoice")
    .eq("reference_id", id)

  if (invoiceJournalError) return { error: invoiceJournalError.message }

  const { error } = await supabase.from("purchase_invoices").delete().eq("id", id)
  if (error) return { error: error.message }

  revalidateTag("finance", {})
  revalidatePath("/finance/purchases")
  revalidatePath("/finance/cash-flow")
  revalidatePath("/finance/journal")
  revalidatePath("/finance/ledger")
  revalidatePath("/finance/trial-balance")
  revalidatePath("/finance/reports")
  revalidatePath("/finance/bank-recon")
  revalidatePath("/finance")
  await logAudit({ entityType: "purchase_invoice", entityId: id, action: "deleted" })
  return { success: true }
}

// ===== Purchase Payments =====

export async function createPurchasePayment(formData: PurchasePaymentFormData & WithRequestId) {
  return withRequestId("createPurchasePayment", formData, (formData) => createPurchasePaymentImpl(formData as PurchasePaymentFormData))
}

async function createPurchasePaymentImpl(formData: PurchasePaymentFormData) {
  const parsed = purchasePaymentSchema.safeParse(formData)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid payment" }
  const validated = parsed.data
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: inv } = await supabase
    .from("purchase_invoices")
    .select("total_amount, amount_paid, status")
    .eq("id", validated.purchase_invoice_id)
    .single()
  if (!inv) return { error: "Purchase invoice not found" }
  if (inv.status === "cancelled") return { error: "This invoice is cancelled." }
  const owed = Math.round((Number(inv.total_amount) - Number(inv.amount_paid)) * 100) / 100
  if (validated.amount > owed + 0.005) {
    return { error: `Payment exceeds the balance due (₹${owed.toFixed(2)}).` }
  }

  const { data, error } = await supabase
    .from("purchase_payments")
    .insert({
      purchase_invoice_id: validated.purchase_invoice_id,
      amount: validated.amount,
      method: validated.method,
      reference: validated.reference || null,
      payment_date: validated.payment_date,
      notes: validated.notes || null,
    })
    .select()
    .single()

  if (error) return { error: error.message }

  revalidateTag("purchase_invoices", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/purchases")
  revalidatePath("/finance/payables")
  revalidatePath("/finance/cash-flow")
  revalidatePath("/finance")
  revalidatePath("/history")
  await logAudit({
    entityType: "purchase_payment",
    entityId: data.id,
    action: "created",
    newValues: {
      purchase_invoice_id: validated.purchase_invoice_id,
      amount: validated.amount,
      method: validated.method,
      payment_date: validated.payment_date,
    },
  })
  return { data }
}

export async function deletePurchasePayment(id: string) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase.from("purchase_payments").delete().eq("id", id)
  if (error) return { error: error.message }

  revalidateTag("purchase_invoices", {})
  revalidateTag("finance", {})
  revalidatePath("/finance/purchases")
  revalidatePath("/finance/payables")
  revalidatePath("/finance/cash-flow")
  revalidatePath("/finance")
  revalidatePath("/history")
  await logAudit({ entityType: "purchase_payment", entityId: id, action: "deleted" })
  return { success: true }
}

// ===== Helpers =====

// ===== Export =====

export async function getPurchaseInvoicesForExport() {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("purchase_invoices")
    .select(`
      *,
      purchase_invoice_items(*)
    `)
    .order("invoice_date", { ascending: false })

  if (error) throw new Error(error.message)

  const invoices = (data ?? []).map((inv) => {
    const cgstPct = !inv.is_igst && inv.tax_rate > 0 ? inv.tax_rate / 2 : 0
    const sgstPct = !inv.is_igst && inv.tax_rate > 0 ? inv.tax_rate / 2 : 0
    const igstPct = inv.is_igst ? inv.tax_rate : 0

    return {
      Vendor: inv.supplier_name,
      "Invoice #": inv.invoice_number ?? "",
      Date: inv.invoice_date ?? "",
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
      Currency: "INR",
      "Payment Terms": inv.notes ?? "",
      "Upload Date": inv.created_at ? inv.created_at.split("T")[0] : "",
      Status: inv.status,
    }
  })

  const lineItems = (data ?? []).flatMap((inv) =>
    (inv.purchase_invoice_items ?? []).map((item: {
      description: string
      quantity: number
      unit_price: number
      amount: number
    }) => ({
      "Invoice Vendor": inv.supplier_name,
      "Invoice #": inv.invoice_number ?? "",
      Description: item.description,
      Quantity: item.quantity,
      "Unit Price": item.unit_price,
      Amount: item.amount,
    }))
  )

  // Total row for invoices sheet
  const sum = (key: string) => invoices.reduce((s, r) => s + (Number((r as Record<string, unknown>)[key]) || 0), 0)
  const invoicesTotalRow: Record<string, unknown> = {
    Vendor: "TOTAL",
    "Invoice #": "", Date: "", "Due Date": "",
    Subtotal: sum("Subtotal"),
    CGST: sum("CGST"), "CGST %": "",
    SGST: sum("SGST"), "SGST %": "",
    IGST: sum("IGST"), "IGST %": "",
    "Tax (Total)": sum("Tax (Total)"),
    Total: sum("Total"),
    Currency: "", "Payment Terms": "", "Upload Date": "", Status: "",
  }

  // Total row for line items sheet
  const lineItemsTotalRow: Record<string, unknown> = {
    "Invoice Vendor": "TOTAL", "Invoice #": "", Description: "",
    Quantity: lineItems.reduce((s, r) => s + (Number(r.Quantity) || 0), 0),
    "Unit Price": "",
    Amount: lineItems.reduce((s, r) => s + (Number(r.Amount) || 0), 0),
  }

  return {
    invoices: [...invoices, invoicesTotalRow],
    lineItems: [...lineItems, lineItemsTotalRow],
  }
}

export async function getPurchaseOrdersForInvoice() {
  const supabase = await createClient()
  const { data } = await supabase
    .from("purchase_orders")
    .select(`
      id, po_number, supplier_name, total_amount,
      items:purchase_order_items(
        quantity_ordered, unit_price, ib_plate_price,
        material:materials(name, circle_type)
      )
    `)
    .in("status", ["received", "partial", "sent"])
    .eq("approval_status", "approved")
    .order("created_at", { ascending: false })

  return data ?? []
}
