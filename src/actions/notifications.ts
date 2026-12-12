"use server"

import { revalidatePath } from "next/cache"
import { unstable_cache } from "@/lib/portal/cache"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { todayIST } from "@/lib/utils"

export async function getNotifications() {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("notifications")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50)

  if (error) throw new Error(error.message)
  return data
}

export async function getUnreadCount() {
  const supabase = await createClient()
  const { count, error } = await supabase
    .from("notifications")
    .select("*", { count: "exact", head: true })
    .eq("is_read", false)

  if (error) return 0
  return count ?? 0
}

export async function markAsRead(id: string) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", id)

  if (error) return { error: error.message }

  revalidatePath("/notifications")
  return { success: true }
}

export async function markAllAsRead() {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("is_read", false)

  if (error) return { error: error.message }

  revalidatePath("/notifications")
  return { success: true }
}

const _getDashboardStats = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const today = todayIST()
    const monthWindowStart = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10)

    const [
      { count: activeOrdersCount },
      { count: confirmedCount },
      { count: inProductionCount },
      { count: dueThisWeekCount },
      { count: overdueOrdersCount },
      { data: firstMaterialPage, count: activeMaterialsCount },
      { data: firstTargetPage, count: productionTargetsCount },
      { data: firstDueInvoicePage, count: dueInvoicesCount },
      { data: recentOrders },
      { data: recentNotifications },
    ] = await Promise.all([
      supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .in("status", ["confirmed", "in_production"]),

      supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("status", "confirmed"),

      supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("status", "in_production"),

      supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .in("status", ["confirmed", "in_production"])
        .lte("deadline", new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0])
        .gte("deadline", today),

      supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .in("status", ["confirmed", "in_production"])
        .lt("deadline", today),

      supabase
        .from("materials")
        .select("id, current_stock, min_stock_level", { count: "exact" })
        .eq("is_active", true)
        .order("id")
        .range(0, 999),

      supabase
        .from("production_targets")
        .select("id, daily_target_qty, actual_qty", { count: "exact" })
        .gte("target_date", monthWindowStart)
        .lte("target_date", today)
        .order("id")
        .range(0, 999),

      supabase
        .from("invoices")
        .select("id, total_amount, amount_paid", { count: "exact" })
        .not("status", "in", "(draft,cancelled)")
        .lte("due_date", today)
        .order("id")
        .range(0, 999),

      supabase
        .from("orders")
        .select(`
          id, order_number, product_variant, total_quantity, deadline, status, priority,
          customer:customers(id, name, company)
        `)
        .order("created_at", { ascending: false })
        .limit(5),

      supabase
        .from("notifications")
        .select("id, type, message, created_at")
        .order("created_at", { ascending: false })
        .limit(8),
    ])

    const activeMaterials = [...(firstMaterialPage ?? [])]
    for (let offset = activeMaterials.length; offset < (activeMaterialsCount ?? 0); offset += 1000) {
      const { data, error } = await supabase
        .from("materials")
        .select("id, current_stock, min_stock_level")
        .eq("is_active", true)
        .order("id")
        .range(offset, offset + 999)
      if (error || !data?.length) break
      activeMaterials.push(...data)
    }
    const productionTargets = [...(firstTargetPage ?? [])]
    for (let offset = productionTargets.length; offset < (productionTargetsCount ?? 0); offset += 1000) {
      const { data, error } = await supabase
        .from("production_targets")
        .select("id, daily_target_qty, actual_qty")
        .gte("target_date", monthWindowStart)
        .lte("target_date", today)
        .order("id")
        .range(offset, offset + 999)
      if (error || !data?.length) break
      productionTargets.push(...data)
    }
    const dueInvoices = [...(firstDueInvoicePage ?? [])]
    for (let offset = dueInvoices.length; offset < (dueInvoicesCount ?? 0); offset += 1000) {
      const { data, error } = await supabase
        .from("invoices")
        .select("id, total_amount, amount_paid")
        .not("status", "in", "(draft,cancelled)")
        .lte("due_date", today)
        .order("id")
        .range(offset, offset + 999)
      if (error || !data?.length) break
      dueInvoices.push(...data)
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const normalizedOrders = (recentOrders ?? []).map((o: any) => ({
      ...o,
      customer: Array.isArray(o.customer) ? o.customer[0] ?? null : o.customer,
    }))

    return {
      activeOrdersCount: activeOrdersCount ?? 0,
      confirmedCount: confirmedCount ?? 0,
      inProductionCount: inProductionCount ?? 0,
      dueThisWeekCount: dueThisWeekCount ?? 0,
      overdueOrdersCount: overdueOrdersCount ?? 0,
      activeMaterialsCount: activeMaterials.length,
      lowStockCount: activeMaterials.filter((material) =>
        Number(material.current_stock) <= Number(material.min_stock_level)
      ).length,
      productionTargetQty: productionTargets.reduce((sum, target) => sum + Number(target.daily_target_qty ?? 0), 0),
      productionActualQty: productionTargets.reduce((sum, target) => sum + Number(target.actual_qty ?? 0), 0),
      dueInvoiceTotal: dueInvoices.reduce((sum, invoice) => sum + Math.max(0, Number(invoice.total_amount ?? 0)), 0),
      dueInvoicePaid: dueInvoices.reduce((sum, invoice) => sum + Math.max(0, Math.min(Number(invoice.amount_paid ?? 0), Number(invoice.total_amount ?? 0))), 0),
      recentOrders: normalizedOrders,
      recentNotifications: recentNotifications ?? [],
    }
  },
  ["dashboard-stats"],
  { tags: ["dashboard", "orders", "materials", "production_targets", "finance", "invoices", "payments"], revalidate: 60 }
)

export async function getDashboardStats() {
  return _getDashboardStats()
}
