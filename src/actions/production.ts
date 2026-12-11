"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { unstable_cache } from "@/lib/portal/cache"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  stageUpdateSchema,
  type StageUpdateFormData,
} from "@/lib/validators/production"
import { logAudit } from "@/actions/audit"
import { bomQtyInStockUnit } from "@/lib/costing"

// ==================== Production Stages ====================

export const getProductionStages = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("production_stages")
      .select("*")
      .order("sequence")
    if (error) throw new Error(error.message)
    return data
  },
  ["production-stages"],
  { tags: ["production-stages"], revalidate: 3600 }
)

// ==================== Production Tracking ====================

const _getProductionOverview = unstable_cache(
  async () => {
    const supabase = createAdminClient()
  // Get active orders with their daily piece logs (stage-free production tracking)
  const { data, error } = await supabase
    .from("orders")
    .select(`
      id, order_number, product_variant, total_quantity, status, deadline, priority,
      customer:customers(id, name, company),
      production_daily_logs(quantity_produced, quantity_rejected)
    `)
    .in("status", ["confirmed", "in_production"])
    .order("deadline", { ascending: true })

  if (error) throw new Error(error.message)

  // Normalize nested relations and roll the daily logs up into produced/rejected totals.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((order: any) => {
    const logs: Array<{ quantity_produced: number; quantity_rejected: number }> =
      order.production_daily_logs ?? []
    const totalProduced = logs.reduce((s, l) => s + (l.quantity_produced ?? 0), 0)
    const totalRejected = logs.reduce((s, l) => s + (l.quantity_rejected ?? 0), 0)
    return {
      id: order.id,
      order_number: order.order_number,
      product_variant: order.product_variant,
      total_quantity: order.total_quantity,
      status: order.status,
      deadline: order.deadline,
      priority: order.priority,
      customer: Array.isArray(order.customer) ? order.customer[0] ?? null : order.customer,
      total_produced: totalProduced,
      total_rejected: totalRejected,
    }
  })
  },
  ["production-overview"],
  { tags: ["production", "orders"], revalidate: 30 }
)

export async function getProductionOverview() {
  return _getProductionOverview()
}

export async function getOrderProduction(orderId: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("orders")
    .select(`
      id, order_number, product_variant, total_quantity, status, deadline, priority,
      customer:customers(id, name, company),
      production_tracking(
        id, status, quantity_completed, quantity_rejected, quantity_input, waste_notes, notes, started_at, completed_at, stage_id, assigned_to,
        stage:production_stages(id, name, sequence, description)
      )
    `)
    .eq("id", orderId)
    .single()

  if (error) throw new Error(error.message)

  // Auto-init tracking rows if none exist (trigger only fires on UPDATE, not INSERT)
  if (
    (!data.production_tracking || data.production_tracking.length === 0) &&
    ["confirmed", "in_production"].includes(data.status)
  ) {
    const { data: stages } = await supabase
      .from("production_stages")
      .select("id")
      .order("sequence")

    if (stages && stages.length > 0) {
      await supabase.from("production_tracking").insert(
        stages.map((s) => ({ order_id: orderId, stage_id: s.id, status: "pending" }))
      )
      // Re-fetch with tracking rows
      const { data: refreshed, error: refreshErr } = await supabase
        .from("orders")
        .select(`
          id, order_number, product_variant, total_quantity, status, deadline, priority,
          customer:customers(id, name, company),
          production_tracking(
            id, status, quantity_completed, quantity_rejected, quantity_input, waste_notes, notes, started_at, completed_at, stage_id, assigned_to,
            stage:production_stages(id, name, sequence, description)
          )
        `)
        .eq("id", orderId)
        .single()
      if (!refreshErr && refreshed) {
        return normalizeOrder(refreshed)
      }
    }
  }

  return normalizeOrder(data)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeOrder(data: any) {
  return {
    ...data,
    customer: Array.isArray(data.customer) ? data.customer[0] ?? null : data.customer,
    production_tracking: (data.production_tracking ?? [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((t: any) => ({
        ...t,
        stage: Array.isArray(t.stage) ? t.stage[0] ?? null : t.stage,
      }))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .sort((a: any, b: any) => (a.stage?.sequence ?? 0) - (b.stage?.sequence ?? 0)),
  }
}

export async function updateProductionStage(
  trackingId: string,
  orderId: string,
  formData: StageUpdateFormData
) {
  const validated = stageUpdateSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase
    .from("production_tracking")
    .update({
      status: validated.status,
      quantity_completed: validated.quantity_completed,
      quantity_rejected: validated.quantity_rejected,
      quantity_input: validated.quantity_input ?? null,
      waste_notes: validated.waste_notes || null,
      notes: validated.notes || null,
    })
    .eq("id", trackingId)

  if (error) return { error: error.message }

  // If moving to in_production, update order status too
  if (validated.status === "in_progress") {
    await supabase
      .from("orders")
      .update({ status: "in_production" })
      .eq("id", orderId)
      .eq("status", "confirmed")
  }

  revalidateTag("production", {})
  revalidatePath("/production")
  revalidatePath(`/production/${orderId}`)
  return { success: true }
}

// ==================== Batch Start ====================

export async function startProductionBatch(
  orderId: string,
  plannedQuantity: number,
  plannedStartDate: string,
  dailyTarget?: number
) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  // Ensure tracking rows exist
  const { data: existing } = await supabase
    .from("production_tracking")
    .select("id")
    .eq("order_id", orderId)

  if (!existing || existing.length === 0) {
    const { data: stages } = await supabase
      .from("production_stages")
      .select("id")
      .order("sequence")

    if (stages && stages.length > 0) {
      await supabase.from("production_tracking").insert(
        stages.map((s) => ({ order_id: orderId, stage_id: s.id, status: "pending" }))
      )
    }
  }

  // Set started_at and daily target note on the first (lowest-sequence) tracking row
  const notesValue = dailyTarget ? `Daily target: ${dailyTarget}` : null
  const { data: firstRow } = await supabase
    .from("production_tracking")
    .select("id")
    .eq("order_id", orderId)
    .order("stage_id", { ascending: true })
    .limit(1)
    .single()

  if (firstRow) {
    await supabase
      .from("production_tracking")
      .update({ started_at: plannedStartDate, notes: notesValue })
      .eq("id", firstRow.id)
  }

  // Update order: mark in_production + store planned quantity in total_quantity if changed
  const updates: Record<string, unknown> = { status: "in_production" }
  if (plannedQuantity > 0) {
    updates.total_quantity = plannedQuantity
  }

  const { error } = await supabase
    .from("orders")
    .update(updates)
    .eq("id", orderId)

  if (error) return { error: error.message }

  revalidateTag("production", {})
  revalidatePath("/production")
  revalidatePath(`/production/${orderId}`)
  return { success: true }
}

// ==================== Daily Production Entry ====================

export async function getOrdersForBatch() {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("orders")
    .select(`
      id, order_number, product_variant, total_quantity, status,
      customer:customers(id, name)
    `)
    .eq("status", "confirmed")
    .order("deadline", { ascending: true })

  if (error) throw new Error(error.message)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((o: any) => ({
    ...o,
    customer: Array.isArray(o.customer) ? o.customer[0] ?? null : o.customer,
  }))
}

export async function getOrdersForProduction() {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("orders")
    .select(`
      id, order_number, product_variant, total_quantity, status,
      customer:customers(id, name)
    `)
    .in("status", ["confirmed", "in_production"])
    .order("deadline", { ascending: true })

  if (error) throw new Error(error.message)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((o: any) => ({
    ...o,
    customer: Array.isArray(o.customer) ? o.customer[0] ?? null : o.customer,
  }))
}

export async function getOrderProductionSummary(orderId: string) {
  const supabase = await createClient()

  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select("id, order_number, product_variant, total_quantity, status")
    .eq("id", orderId)
    .single()

  if (orderErr) throw new Error(orderErr.message)

  const { data: tracking } = await supabase
    .from("production_tracking")
    .select("id, status, quantity_completed, quantity_rejected, stage:production_stages(id, name, sequence)")
    .eq("order_id", orderId)
    .order("stage_id", { ascending: true })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const normalized = (tracking ?? []).map((t: any) => ({
    ...t,
    stage: Array.isArray(t.stage) ? t.stage[0] ?? null : t.stage,
  }))

  // Use last completed stage qty or current in_progress stage qty as "produced"
  const lastCompleted = normalized.filter((t) => t.status === "completed").pop()
  const inProgress = normalized.find((t) => t.status === "in_progress")
  const activeTracking = inProgress ?? lastCompleted ?? null

  const totalProduced = activeTracking?.quantity_completed ?? 0
  const totalRejected = activeTracking?.quantity_rejected ?? 0

  return {
    order,
    activeTracking,
    totalProduced,
    totalRejected,
    pending: Math.max(0, order.total_quantity - totalProduced),
    tracking: normalized,
  }
}

export async function addDailyProduction(
  orderId: string,
  trackingId: string,
  addQtyProduced: number,
  addQtyRejected: number,
  currentQtyCompleted: number,
  currentQtyRejected: number,
  notes?: string
) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  if (addQtyProduced <= 0) return { error: "Produced quantity must be greater than 0" }

  const newCompleted = currentQtyCompleted + addQtyProduced
  const newRejected = currentQtyRejected + (addQtyRejected || 0)

  const { error } = await supabase
    .from("production_tracking")
    .update({
      quantity_completed: newCompleted,
      quantity_rejected: newRejected,
      status: "in_progress",
      notes: notes || null,
    })
    .eq("id", trackingId)

  if (error) return { error: error.message }

  // Mark order as in_production if still confirmed
  await supabase
    .from("orders")
    .update({ status: "in_production" })
    .eq("id", orderId)
    .eq("status", "confirmed")

  revalidateTag("production", {})
  revalidatePath("/production")
  revalidatePath(`/production/${orderId}`)
  return { success: true }
}

// ==================== Daily Production Log ====================

/**
 * Logs a day's production. The whole write (costing gate, stock sufficiency under row locks, the log, the
 * stock ledger, FIFO batch consumption / return, warehouse item and order status) is ONE database
 * transaction — log_production_atomic (migration 00105) — so it is fast (a handful of round trips instead of
 * ~20) and all-or-nothing. Unit conversion and wastage stay here (src/lib/costing.ts) and are passed in as
 * per-piece quantities per BOM material.
 */
export async function logDailyProduction(data: {
  order_id: string
  log_date: string
  quantity_produced: number
  quantity_rejected: number
  notes?: string
}): Promise<{ error?: string } | { success: boolean; warning?: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: order } = await supabase
    .from("orders")
    .select("order_number, product_variant")
    .eq("id", data.order_id)
    .maybeSingle()
  if (!order) return { error: "Order not found" }

  const admin = createAdminClient()
  const { data: bom } = await admin
    .from("bom_headers")
    .select("id, product_sku")
    .eq("product_name", order.product_variant)
    .eq("is_active", true)
    .maybeSingle()

  const { data: bomItems } = bom
    ? await admin
        .from("bom_items")
        .select("qty_required, unit, wastage_pct, material:materials(id, weight_kg, circle_type, diameter_mm, thickness_mm, name, unit)")
        .eq("bom_id", bom.id)
    : { data: null }

  const lines = (bomItems ?? []).flatMap((bi) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mat = (Array.isArray(bi.material) ? bi.material[0] : bi.material) as any
    if (!mat) return []
    return [{
      material_id: mat.id as string,
      per_piece: bomQtyInStockUnit(bi.qty_required, mat, bi.unit) * (1 + (bi.wastage_pct ?? 0) / 100),
    }]
  })

  const { data: result, error } = await supabase.rpc("log_production_atomic", {
    p_order_id: data.order_id,
    p_log_date: data.log_date,
    p_produced: data.quantity_produced,
    p_rejected: data.quantity_rejected,
    p_notes: data.notes ?? "",
    p_lines: lines,
    p_product_sku: bom?.product_sku ?? null,
  })
  if (error) {
    return { error: error.code === "P0001" ? error.message : "Could not save production. Nothing was changed — please try again." }
  }
  const out = result as { delta: number; order_number: string; old_status: string; new_status: string }

  await logAudit({
    entityType: "production_log",
    entityId: data.order_id,
    entityLabel: `${order.order_number} — ${data.log_date}`,
    action: "created",
    newValues: { quantity_produced: data.quantity_produced, quantity_rejected: data.quantity_rejected },
  })
  if (out.new_status !== out.old_status) {
    await logAudit({
      entityType: "order",
      entityId: data.order_id,
      entityLabel: order.order_number,
      action: "status_changed",
      oldValues: { status: out.old_status },
      newValues: { status: out.new_status },
    })
    revalidateTag("orders", {})
    revalidatePath("/orders")
    revalidatePath(`/orders/${data.order_id}`)
  }

  if (out.delta !== 0) {
    revalidateTag("materials", {})
    revalidateTag("stock_transactions", {})
  }
  revalidateTag("warehouse_items", {})
  revalidatePath("/warehouse")
  revalidatePath(`/production/${data.order_id}`)
  revalidateTag("production", {})
  revalidatePath("/production")
  return { success: true }
}

export async function getDailyLogs(orderId: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("production_daily_logs")
    .select("*")
    .eq("order_id", orderId)
    .order("log_date", { ascending: false })
    .limit(30)

  if (error) throw new Error(error.message)
  return data ?? []
}
