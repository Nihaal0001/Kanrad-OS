"use server"

import { billDueDateFromToday, todayIST } from "@/lib/payment-terms"
import { bomQtyInStockUnit, circleLineFromKg, circleWeightFor, isCircleMaterial, type CircleCostable } from "@/lib/costing"
import { revalidatePath, revalidateTag, updateTag } from "next/cache"
import { revalidatePortalPath } from "@/lib/portal/revalidate"
import { unstable_cache } from "@/lib/portal/cache"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  materialSchema,
  stockAdjustmentSchema,
  purchaseOrderSchema,
  type MaterialFormData,
  type StockAdjustmentFormData,
  type PurchaseOrderFormData,
} from "@/lib/validators/inventory"
import { logAudit } from "@/actions/audit"
import { withRequestId, type WithRequestId } from "@/lib/idempotency"

const MASTER_CREATOR_AUTH_ID = "495f2f28-9a16-43bf-bc46-15cac6dcdb22"

async function requireAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("auth_id", user.id)
    .maybeSingle()

  if (profile?.role !== "admin") return { error: "Forbidden: admin only" }
  return { supabase, userId: user.id }
}

/** Keep the supplier-facing PO total exact for kg-priced circles. The database's
 * legacy item trigger uses pieces x rounded unit cost, so call this after any PO
 * item insert/update that could overwrite total_amount. */
async function syncExactPurchaseOrderTotal(poId: string): Promise<string | null> {
  const admin = createAdminClient()
  const { data: lines, error: linesError } = await admin
    .from("purchase_order_items")
    .select("quantity_ordered, unit_price, quantity_kg, price_per_kg, ib_plate_price")
    .eq("purchase_order_id", poId)
  if (linesError) return linesError.message

  const exactTotal = (lines ?? []).reduce((sum, line) => {
    const amount = line.quantity_kg != null && line.price_per_kg != null
      ? Number(line.quantity_kg) * Number(line.price_per_kg) + Number(line.quantity_ordered) * Number(line.ib_plate_price ?? 0)
      : Number(line.quantity_ordered) * Number(line.unit_price)
    return sum + amount
  }, 0)

  const { error } = await admin
    .from("purchase_orders")
    .update({ total_amount: Math.round(exactTotal * 100) / 100 })
    .eq("id", poId)
  return error?.message ?? null
}

// ==================== Categories ====================

export const getCategories = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("material_categories")
      .select("*")
      .order("name")

    if (error) throw new Error(error.message)
    return data
  },
  ["material-categories"],
  { tags: ["categories"], revalidate: 3600 }
)

export async function createCategory(name: string): Promise<{ error: string } | { data: { id: string; name: string } }> {
  const auth = await requireAdmin()
  if ("error" in auth) return { error: auth.error ?? "Not allowed" }
  const clean = name.trim().replace(/\s+/g, " ")
  if (!clean) return { error: "Enter a category name" }
  if (clean.length > 60) return { error: "Category name is too long (60 characters max)" }

  const admin = createAdminClient()
  const { data: existing } = await admin.from("material_categories").select("id").ilike("name", clean.replace(/[%_]/g, "\\$&")).maybeSingle()
  if (existing) return { error: `A category named "${clean}" already exists` }

  const { data, error } = await admin.from("material_categories").insert({ name: clean }).select("id, name").single()
  if (error || !data) return { error: "Could not add the category. Please try again." }

  revalidateTag("categories", {})
  revalidatePath("/inventory")
  revalidatePath("/master-inventory")
  await logAudit({ entityType: "material_category", entityId: data.id, action: "created", newValues: { name: clean } })
  return { data }
}

// ==================== Materials ====================

export const getMaterials = unstable_cache(
  async (filters?: { category_id?: string; search?: string; low_stock?: boolean }) => {
    const supabase = createAdminClient()
    let query = supabase
      .from("materials")
      .select("*, category:material_categories(id, name)")
      .eq("is_active", true)
      .order("sku", { ascending: true })

    if (filters?.category_id) {
      query = query.eq("category_id", filters.category_id)
    }
    if (filters?.search) {
      const escaped = filters.search.replace(/%/g, "\\%").replace(/_/g, "\\_")
      query = query.or(`name.ilike.%${escaped}%,sku.ilike.%${escaped}%`)
    }
    if (filters?.low_stock) {
      query = query.lte("current_stock", "min_stock_level" as unknown as number)
    }

    const { data, error } = await query
    if (error) throw new Error(error.message)
    return data
  },
  ["materials"],
  { tags: ["materials"], revalidate: 60 }
)

export async function getMaterial(id: string) {
  return unstable_cache(
    async () => {
      const supabase = createAdminClient()
      const { data, error } = await supabase
        .from("materials")
        .select("*, category:material_categories(*)")
        .eq("id", id)
        .single()

      if (error) throw new Error(error.message)
      return data
    },
    [`material-${id}`],
    { tags: ["materials"], revalidate: 60 }
  )()
}

/** Materials pulled from the BOMs of the products on the given orders — used to
 *  scope the PO material picker to what's actually needed once orders are linked.
 *  Each material also carries how many units the order(s) require and the
 *  resulting shortage against current stock, so the picker can suggest a
 *  purchase quantity instead of just narrowing the list. */
export async function getMaterialsForOrders(orderIds: string[]) {
  if (orderIds.length === 0) return []

  const supabase = createAdminClient()

  const { data: items, error: itemsError } = await supabase
    .from("order_items")
    .select("product_variant, quantity")
    .in("order_id", orderIds)
  if (itemsError) throw new Error(itemsError.message)

  // Total ordered quantity per product across all linked orders/line items.
  const qtyByProduct = new Map<string, number>()
  for (const i of items ?? []) {
    if (!i.product_variant) continue
    qtyByProduct.set(i.product_variant, (qtyByProduct.get(i.product_variant) ?? 0) + i.quantity)
  }
  const productNames = [...qtyByProduct.keys()]
  if (productNames.length === 0) return []

  const { data: boms, error: bomError } = await supabase
    .from("bom_headers")
    .select("product_name, bom_items(qty_required, unit, wastage_pct, material:materials(*, category:material_categories(id, name)))")
    .in("product_name", productNames)
    .eq("is_active", true)
  if (bomError) throw new Error(bomError.message)

  const byId = new Map()
  for (const bom of boms ?? []) {
    const orderedQty = qtyByProduct.get(bom.product_name) ?? 0
    for (const item of bom.bom_items ?? []) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mat = Array.isArray(item.material) ? item.material[0] : item.material as any
      if (!mat) continue
      // A circle counted in pcs is drawn from stock in kg (pcs × weight per piece)
      const perUnit = bomQtyInStockUnit(item.qty_required, mat, item.unit) * (1 + (item.wastage_pct ?? 0) / 100)
      const required = perUnit * orderedQty
      const existing = byId.get(mat.id)
      const requiredQty = (existing?.requiredQty ?? 0) + required
      const shortage = Math.max(0, requiredQty - (mat.current_stock ?? 0))
      byId.set(mat.id, { ...mat, requiredQty, shortage })
    }
  }

  return [...byId.values()]
    .map((m) => ({
      ...m,
      requiredQtyExact: m.requiredQty,
      requiredQty: Math.round(m.requiredQty * 100) / 100,
      shortage: Math.round(m.shortage * 100) / 100,
      category_name: (m.category as { name: string } | null)?.name ?? null,
    }))
    .sort((a, b) => a.sku.localeCompare(b.sku))
}

/** For a customer order, which materials already have an open purchase order
 *  raised against them — i.e. a linked PO that hasn't been rejected/cancelled
 *  and still has quantity left to receive. Used to stop a second PO being
 *  raised for the same shortage while the first is still in flight. */
export async function getOpenPOsForOrderMaterials(orderId: string) {
  const supabase = createAdminClient()

  const { data: links, error: linksError } = await supabase
    .from("purchase_order_orders")
    .select("purchase_order:purchase_orders(id, po_number, status, approval_status)")
    .eq("order_id", orderId)

  if (linksError) throw new Error(linksError.message)

  type POLink = { id: string; po_number: string; status: string; approval_status: string }
  const pos = (links ?? [])
    .map((l) => (Array.isArray(l.purchase_order) ? l.purchase_order[0] : l.purchase_order) as POLink | null)
    .filter((po): po is POLink => !!po && po.status !== "cancelled" && po.approval_status !== "rejected")

  if (pos.length === 0) return {}

  const { data: items, error: itemsError } = await supabase
    .from("purchase_order_items")
    .select("material_id, quantity_ordered, quantity_received, purchase_order_id")
    .in("purchase_order_id", pos.map((p) => p.id))

  if (itemsError) throw new Error(itemsError.message)

  const poById = new Map(pos.map((p) => [p.id, p]))
  const byMaterial: Record<string, { po_number: string; approval_status: string; status: string }> = {}

  for (const item of items ?? []) {
    if (item.quantity_received >= item.quantity_ordered) continue // fully received — resolved
    const po = poById.get(item.purchase_order_id)
    if (!po) continue
    byMaterial[item.material_id] = { po_number: po.po_number, approval_status: po.approval_status, status: po.status }
  }

  return byMaterial
}

function materialError(error: { code?: string; message: string }) {
  if (error.code === "23505") return "A material with this SKU already exists — use a different SKU."
  return error.message
}

export async function createMaterial(formData: MaterialFormData) {
  const parsed = materialSchema.safeParse(formData)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid material details" }
  const validated = parsed.data
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: creatorProfile } = await supabase
    .from("profiles").select("role, is_active").eq("auth_id", user.id).maybeSingle()
  if (user.id !== MASTER_CREATOR_AUTH_ID || creatorProfile?.role !== "admin" || creatorProfile?.is_active !== true) {
    return { error: "Only Karthik's admin account can add items to Master Inventory." }
  }

  // Strip the UI-only is_circle flag; clear circle fields if not a circle
  const { is_circle, opening_stock, ...rest } = validated
  const openingStock = opening_stock && opening_stock > 0 ? opening_stock : 0

  // Setting stock directly is an admin action (same rule as stock adjustments)
  if (openingStock > 0) {
    const { data: profile } = await supabase
      .from("profiles").select("role").eq("auth_id", user.id).maybeSingle()
    if (profile?.role !== "admin") return { error: "Only an admin can set the opening stock." }
  }
  const circleFields = is_circle
    ? { diameter_mm: rest.diameter_mm ?? null, thickness_mm: rest.thickness_mm ?? null, circle_type: rest.circle_type ?? null }
    : { diameter_mm: null, thickness_mm: null, circle_type: null }

  const cleaned = Object.fromEntries(
    Object.entries({ ...rest, ...circleFields }).map(([k, v]) => [k, v === "" ? null : v])
  )

  const { data, error } = await supabase
    .from("materials")
    .insert(cleaned)
    .select()
    .single()

  if (error) return { error: materialError(error) }

  // Opening stock goes in through the ledger (a trigger updates current_stock),
  // plus a FIFO batch so production can consume it.
  let warning: string | undefined
  if (openingStock > 0) {
    const { error: txnError } = await supabase.from("stock_transactions").insert({
      material_id: data.id,
      type: "adjustment",
      quantity: openingStock,
      reference_type: "manual",
      notes: "Opening stock",
    })
    if (txnError) {
      warning = `Material added, but the opening stock could not be saved: ${txnError.message}`
    } else {
      const { error: batchError } = await createAdminClient().from("stock_batches").insert({
        material_id: data.id,
        quantity_remaining: openingStock,
        unit_cost: Number(cleaned.cost_per_unit) || 0,
      })
      if (batchError) console.error("[createMaterial] opening batch failed:", batchError.message)
    }
  }

  revalidateTag("materials", {})
  revalidateTag("stock_transactions", {})
  revalidatePath("/inventory")

  await logAudit({
    entityType: "material",
    entityId: data.id,
    entityLabel: data.name,
    action: "created",
    newValues: { ...cleaned, ...(openingStock > 0 ? { opening_stock: openingStock } : {}) },
  })

  return { data, warning }
}

export async function updateMaterial(id: string, formData: MaterialFormData) {
  const parsed = materialSchema.safeParse(formData)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid material details" }
  const validated = parsed.data
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { is_circle, opening_stock: _ignoredOpeningStock, ...rest } = validated
  const circleFields = is_circle
    ? { diameter_mm: rest.diameter_mm ?? null, thickness_mm: rest.thickness_mm ?? null, circle_type: rest.circle_type ?? null }
    : { diameter_mm: null, thickness_mm: null, circle_type: null }

  const cleaned = Object.fromEntries(
    Object.entries({ ...rest, ...circleFields }).map(([k, v]) => [k, v === "" ? null : v])
  )

  const { data, error } = await supabase
    .from("materials")
    .update(cleaned)
    .eq("id", id)
    .select()
    .single()

  if (error) return { error: materialError(error) }

  revalidateTag("materials", {})
  revalidatePath("/inventory")
  revalidatePath(`/inventory/${id}`)

  await logAudit({
    entityType: "material",
    entityId: id,
    entityLabel: data.name,
    action: "updated",
    newValues: cleaned,
  })

  return { data }
}

export async function updateMaterialItemPrice(id: string, price: number | null) {
  const auth = await requireAdmin()
  if ("error" in auth) return { error: auth.error ?? "Admin access required" }
  if (price !== null && (!Number.isFinite(price) || price < 0 || price > 9999999999.99)) {
    return { error: "Enter a valid non-negative item price" }
  }

  const { data: before, error: readError } = await auth.supabase
    .from("materials").select("name, item_price").eq("id", id).single()
  if (readError || !before) return { error: "Material not found" }

  const { data, error } = await auth.supabase
    .from("materials").update({ item_price: price }).eq("id", id)
    .select("id, name, item_price, item_price_updated_by, item_price_updated_at").single()
  if (error || !data) return { error: error?.message ?? "Could not update item price" }

  updateTag("materials")
  updateTag("bom")
  await revalidatePortalPath("/inventory")
  await revalidatePortalPath("/master-inventory")
  await revalidatePortalPath(`/inventory/${id}`)
  await revalidatePortalPath("/products", "layout")
  await revalidatePortalPath("/inventory/purchase-orders/new")
  await logAudit({
    entityType: "material",
    entityId: id,
    entityLabel: data.name,
    action: "updated",
    oldValues: { item_price: before.item_price },
    newValues: { item_price: data.item_price },
  })
  return { data }
}

export async function getLastPurchasePrice(materialId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }
  const { data: profile } = await supabase
    .from("profiles").select("is_active").eq("auth_id", user.id).maybeSingle()
  if (!profile || profile.is_active === false) return { error: "Not allowed" }
  const { data: material, error: materialError } = await supabase
    .from("materials").select("item_price").eq("id", materialId).single()
  if (materialError) return { error: materialError.message }
  // A saved master price takes precedence, even if there has never been a PO.
  // Read it freshly so cached pickers cannot apply an older default.
  if (material.item_price != null) return { data: null, item_price: Number(material.item_price) }
  const { data, error } = await createAdminClient()
    .rpc("last_po_material_price", { p_material_id: materialId })
  if (error) return { error: error.message }
  return { data: (data?.[0] ?? null) as { unit_price: number; price_per_kg: number | null; order_date: string } | null, item_price: null }
}

export async function zeroAllMaterialStock(secret?: string) {
  // Either the cron secret (only when one is actually configured), or a signed-in admin.
  const cronOk = !!process.env.CRON_SECRET && secret === process.env.CRON_SECRET
  if (!cronOk) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: "Not authenticated" }
    const { data: profile } = await supabase.from("profiles").select("role").eq("auth_id", user.id).maybeSingle()
    if (profile?.role !== "admin") return { error: "Only an admin can reset stock." }
  }

  const admin = createAdminClient()

  const { data: materials, error: fetchError } = await admin
    .from("materials")
    .select("id")
    .eq("is_active", true)

  if (fetchError) return { error: fetchError.message }
  if (!materials || materials.length === 0) return { success: true, updated: 0 }

  let updated = 0
  for (const mat of materials) {
    const { error } = await admin
      .from("materials")
      .update({ current_stock: 0 })
      .eq("id", mat.id)
    if (!error) updated++
  }

  revalidateTag("materials", {})
  revalidatePath("/inventory")
  revalidatePath("/master-inventory")

  await logAudit({
    entityType: "material",
    action: "updated",
    newValues: { bulk_action: "zero_all_stock", updated },
  })

  return { success: true, updated }
}

/**
 * Parses diameter and thickness from "Alu Circle 263 X 3 MM" style names.
 * Finds the first "number X number" pattern in the name.
 */
function parseCircleDimensions(name: string): { dia: number; thick: number } | null {
  const m = name.match(/(\d+(?:\.\d+)?)\s*[xX*]\s*(\d+(?:\.\d+)?)/i)
  if (!m) return null
  const dia = parseFloat(m[1])
  const thick = parseFloat(m[2])
  return dia > 0 && thick > 0 ? { dia, thick } : null
}

export async function applyCirclePricing(aluPricePerKg: number) {
  const supabase = await createClient()
  const admin = createAdminClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  if (!aluPricePerKg || aluPricePerKg <= 0) return { error: "Price must be greater than 0" }

  // Detect circles by name — circle_type is null for existing records
  const { data: all, error: fetchError } = await admin
    .from("materials")
    .select("id, name, circle_type, diameter_mm, thickness_mm")
    .ilike("name", "Alu Circle %")
    .eq("is_active", true)

  if (fetchError) return { error: fetchError.message }
  if (!all || all.length === 0) return { error: 'No materials found with names starting "Alu Circle"' }

  const updates: {
    id: string
    cost_per_unit: number
    diameter_mm: number
    thickness_mm: number
    circle_type: string
  }[] = []
  let skipped = 0

  for (const c of all) {
    const parsed = parseCircleDimensions(c.name)
    if (!parsed) { skipped++; continue }
    const { dia, thick } = parsed
    const costPerPiece = Math.round(dia * dia * thick * 0.000002127 * aluPricePerKg * 100) / 100
    updates.push({
      id: c.id,
      cost_per_unit: costPerPiece,
      diameter_mm: dia,
      thickness_mm: thick,
      circle_type: c.circle_type ?? "non_ib",
    })
  }

  if (updates.length === 0) return { error: "Could not parse dimensions from any circle material names" }

  for (const { id, ...fields } of updates) {
    const { error: updateError } = await admin
      .from("materials")
      .update(fields)
      .eq("id", id)
    if (updateError) return { error: updateError.message }
  }

  updateTag("materials")
  updateTag("bom")
  await revalidatePortalPath("/master-inventory")
  await revalidatePortalPath("/inventory")
  await revalidatePortalPath("/finance/costing", "layout")
  await revalidatePortalPath("/products/costing")

  await logAudit({
    entityType: "material",
    action: "updated",
    newValues: { bulk_action: "apply_circle_pricing", price_per_kg: aluPricePerKg, updated: updates.length, skipped },
  })

  return { success: true, updated: updates.length, skipped }
}

export interface MaterialDeactivationCheck {
  openPos: string[]
  activeBoms: string[]
  stockOnHand: number
  stockValue: number
}

/** What would stop (open POs, active BOMs) or deserve a warning (stock on hand) before deactivating a material. */
export async function getMaterialDeactivationCheck(id: string): Promise<{ data?: MaterialDeactivationCheck; error?: string }> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("material_deactivation_check", { p_material_id: id })
  if (error || !data) return { error: "Could not check this material. Please try again." }
  const c = data as { open_pos?: string[]; active_boms?: string[]; stock_on_hand?: number; stock_value?: number }
  return { data: { openPos: c.open_pos ?? [], activeBoms: c.active_boms ?? [], stockOnHand: Number(c.stock_on_hand ?? 0), stockValue: Number(c.stock_value ?? 0) } }
}

export async function canManageMaterials(): Promise<boolean> {
  const supabase = await createClient()
  const { data } = await supabase.rpc("can_manage_materials")
  return data === true
}

function friendlyMaterialError(error: { code?: string; message: string }) {
  return error.code === "P0001" ? error.message : "Could not update the material. Please try again."
}

/** Deactivate (never deletes). The database refuses while open POs or active BOMs use the material. */
export async function deactivateMaterial(id: string, reason: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase.rpc("deactivate_material", { p_material_id: id, p_reason: reason })
  if (error) return { error: friendlyMaterialError(error) }

  revalidateTag("materials", {})
  revalidatePath("/inventory")
  revalidatePath("/master-inventory")
  await logAudit({ entityType: "material", entityId: id, action: "deleted", newValues: { deactivated: true, reason } })
  return { success: true as const }
}

export async function reactivateMaterial(id: string, reason: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase.rpc("reactivate_material", { p_material_id: id, p_reason: reason })
  if (error) return { error: friendlyMaterialError(error) }

  revalidateTag("materials", {})
  revalidatePath("/inventory")
  revalidatePath("/master-inventory")
  await logAudit({ entityType: "material", entityId: id, action: "updated", newValues: { reactivated: true, reason } })
  return { success: true as const }
}

export async function getInactiveMaterials() {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("materials")
    .select("id, sku, name, current_stock, deactivated_at, deactivation_reason")
    .eq("is_active", false)
    .order("sku", { ascending: true })
  if (error) throw new Error(error.message)
  return data ?? []
}

// ==================== Stock Transactions ====================

export async function getStockTransactions(materialId: string) {
  return unstable_cache(
    async () => {
      const supabase = createAdminClient()
      const { data, error } = await supabase
        .from("stock_transactions")
        .select("*")
        .eq("material_id", materialId)
        .order("created_at", { ascending: false })

      if (error) throw new Error(error.message)
      return data
    },
    [`stock-transactions-${materialId}`],
    { tags: ["stock_transactions"], revalidate: 60 }
  )()
}

export async function createStockTransaction(formData: StockAdjustmentFormData & WithRequestId) {
  return withRequestId("createStockTransaction", formData, (formData) => createStockTransactionImpl(formData as StockAdjustmentFormData))
}

async function createStockTransactionImpl(formData: StockAdjustmentFormData) {
  const auth = await requireAdmin()
  if ("error" in auth) return auth
  const { supabase } = auth
  const admin = createAdminClient()

  const parsed = stockAdjustmentSchema.safeParse(formData)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid adjustment" }
  const validated = parsed.data

  const isOutbound = validated.type === "production_out"
  const quantity = isOutbound ? -Math.abs(validated.quantity) : Math.abs(validated.quantity)
  const quantityKg = validated.quantity_kg == null
    ? null
    : isOutbound ? -Math.abs(validated.quantity_kg) : Math.abs(validated.quantity_kg)

  const { error } = await supabase.from("stock_transactions").insert({
    material_id: validated.material_id,
    type: validated.type,
    quantity,
    quantity_kg: quantityKg,
    reference_type: "manual",
    notes: validated.notes || null,
  })

  if (error) return { error: error.message }

  // FIFO: consume oldest batches first on outbound movements
  if (isOutbound) {
    let remaining = Math.abs(validated.quantity)
    const { data: batches } = await admin
      .from("stock_batches")
      .select("id, quantity_remaining")
      .eq("material_id", validated.material_id)
      .gt("quantity_remaining", 0)
      .order("received_at", { ascending: true })

    for (const batch of batches ?? []) {
      if (remaining <= 0) break
      const consume = Math.min(remaining, batch.quantity_remaining)
      await admin
        .from("stock_batches")
        .update({ quantity_remaining: batch.quantity_remaining - consume })
        .eq("id", batch.id)
      remaining -= consume
    }
  }

  revalidateTag("materials", {})
  revalidateTag("stock_transactions", {})
  revalidateTag("dashboard", {})
  revalidatePath("/inventory")
  revalidatePath(`/inventory/${validated.material_id}`)

  await logAudit({
    entityType: "stock_transaction",
    entityId: validated.material_id,
    action: "created",
    newValues: { type: validated.type, quantity, quantity_kg: quantityKg, notes: validated.notes || undefined },
  })

  return { success: true }
}

// ==================== Purchase Orders ====================

export async function getPurchaseOrders(filters?: { status?: string; approval_status?: string; search?: string }) {
  return unstable_cache(
    async () => {
      const supabase = createAdminClient()
      let query = supabase
        .from("purchase_orders")
        .select("*, items:purchase_order_items(quantity_ordered, quantity_received, material:materials(unit))")
        .order("created_at", { ascending: false })

      if (filters?.status) query = query.eq("status", filters.status)
      if (filters?.approval_status) query = query.eq("approval_status", filters.approval_status)
      if (filters?.search) {
        const escaped = filters.search.replace(/%/g, "\\%").replace(/_/g, "\\_")
        query = query.or(`po_number.ilike.%${escaped}%,supplier_name.ilike.%${escaped}%`)
      }

      const { data, error } = await query
      if (error) throw new Error(error.message)
      return data
    },
    [`purchase-orders-${filters?.status ?? "all"}-${filters?.approval_status ?? "all"}-${filters?.search ?? ""}`],
    { tags: ["purchase_orders"], revalidate: 60 }
  )()
}

export async function getPurchaseOrder(id: string) {
  return unstable_cache(
    async () => {
      const supabase = createAdminClient()
      const { data, error } = await supabase
        .from("purchase_orders")
        .select(`
          *,
          supplier:suppliers(id, name, company, address, city, state, gstin, phone, email),
          items:purchase_order_items(
            *,
            material:materials(id, name, sku, unit, diameter_mm, thickness_mm, circle_type),
            receipts:purchase_order_receipts(id, order_id, quantity, received_at, bill_no),
            variance_approvals:purchase_order_receipt_approvals(id, requested_quantity, current_received, expected_quantity, bill_no, status, created_at)
          ),
          linked_orders:purchase_order_orders(order:orders(id, order_number, product_variant))
        `)
        .eq("id", id)
        .single()

      if (error) throw new Error(error.message)

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const linkedOrders = ((data as any).linked_orders ?? [])
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((l: any) => (Array.isArray(l.order) ? l.order[0] : l.order))
        .filter(Boolean)

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const supplier = Array.isArray((data as any).supplier) ? (data as any).supplier[0] : (data as any).supplier

      return { ...data, supplier: supplier ?? null, linked_orders: linkedOrders }
    },
    [`purchase-order-${id}`],
    { tags: ["purchase_orders"], revalidate: 60 }
  )()
}

export async function createPurchaseOrder(formData: PurchaseOrderFormData & WithRequestId) {
  return withRequestId("createPurchaseOrder", formData, (formData) => createPurchaseOrderImpl(formData as PurchaseOrderFormData))
}

async function createPurchaseOrderImpl(formData: PurchaseOrderFormData) {
  const parsed = purchaseOrderSchema.safeParse(formData)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid purchase order details" }
  const validated = parsed.data
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: supplier, error: supplierError } = await supabase
    .from("suppliers")
    .select("id, name, phone")
    .eq("id", validated.supplier_id)
    .single()

  if (supplierError || !supplier) return { error: "Selected supplier was not found" }

  // Circles are ordered only in kg. Their stored quantity, receiving and stock are always
  // whole pieces. IB pricing is weight x aluminium price/kg + IB plate price.
  type CircleMat = CircleCostable & { id: string; name: string }
  const { data: matRows } = await supabase
    .from("materials")
    .select("id, name, unit, circle_type, weight_kg, diameter_mm, thickness_mm")
    .in("id", validated.items.map((i) => i.material_id))
  const circleMats = new Map<string, CircleMat>(
    ((matRows ?? []) as CircleMat[]).filter((m) => isCircleMaterial(m)).map((m) => [m.id, m])
  )
  const circleLines = new Map<number, { pieces: number; unitPrice: number; lineAmount: number; weight: number; kg: number | null; pricePerKg: number | null; plate: number | null }>()
  for (const [idx, item] of validated.items.entries()) {
    const mat = circleMats.get(item.material_id)
    if (!mat) continue
    const weight = circleWeightFor(mat)

    if (mat.circle_type === "ib") {
      if (!weight || weight <= 0) return { error: `Set the diameter and thickness for IB circle ${mat.name} so its utensil weight can be calculated` }
      if (!item.price_per_kg || item.price_per_kg <= 0) return { error: `Enter the aluminium price per kg for IB circle ${mat.name}` }
      if (!item.ib_plate_price || item.ib_plate_price <= 0) return { error: `Enter the IB plate price for ${mat.name}` }
    }

    if (!item.quantity_kg || item.quantity_kg <= 0) return { error: `Enter the kg quantity for circle ${mat.name}` }
    if (!weight || weight <= 0) return { error: `The weight of circle ${mat.name} could not be worked out from its size` }
    if (!item.price_per_kg || item.price_per_kg <= 0) return { error: `Enter the price per kg of circle ${mat.name}` }
    const plate = mat.circle_type === "ib" ? item.ib_plate_price! : 0
    const { pieces, unitPrice, lineAmount } = circleLineFromKg(item.quantity_kg, item.price_per_kg, weight, plate)
    if (pieces < 1) return { error: `${item.quantity_kg} kg is less than one piece of circle ${mat.name}` }
    circleLines.set(idx, { pieces, unitPrice, lineAmount, weight, kg: item.quantity_kg, pricePerKg: item.price_per_kg, plate: mat.circle_type === "ib" ? plate : null })
  }

  const { items, order_ids, ...poData } = validated
  const cleaned = Object.fromEntries(
    Object.entries(poData).map(([k, v]) => [k, v === "" ? null : v])
  ) as Record<string, unknown>

  const { data: po, error: poError } = await supabase
    .from("purchase_orders")
    .insert({
      ...cleaned,
      supplier_name: supplier.name,
      supplier_contact: supplier.phone,
      po_number: "", // trigger will set this
    })
    .select()
    .single()

  if (poError) {
    console.error("[createPurchaseOrder] header insert failed:", poError.message)
    return { error: "Could not create the purchase order. Please check the details and try again." }
  }

  const poItems = items.map((item, idx) => {
    const mat = circleMats.get(item.material_id)
    const line = circleLines.get(idx)
    if (line) {
      return {
        purchase_order_id: po.id,
        material_id: item.material_id,
        quantity_ordered: line.pieces,
        unit_price: line.unitPrice,
        weight_kg: line.weight,
        quantity_kg: line.kg,
        price_per_kg: line.pricePerKg,
        ib_plate_price: line.plate,
      }
    }
    const weight = mat ? circleWeightFor(mat) : null
    return {
      purchase_order_id: po.id,
      material_id: item.material_id,
      quantity_ordered: item.quantity_ordered,
      unit_price: item.unit_price,
      weight_kg: weight ?? null,
    }
  })

  const { error: itemsError } = await supabase
    .from("purchase_order_items")
    .insert(poItems)

  if (itemsError) {
    console.error("[createPurchaseOrder] line insert failed:", itemsError.message)
    await supabase.from("purchase_orders").delete().eq("id", po.id)
    return { error: "Could not save the purchase order lines, so nothing was saved. Please try again." }
  }

  const totalError = await syncExactPurchaseOrderTotal(po.id)
  if (totalError) {
    await supabase.from("purchase_orders").delete().eq("id", po.id)
    return { error: `Could not calculate the purchase order total: ${totalError}` }
  }

  if (order_ids && order_ids.length > 0) {
    const links = order_ids.map((orderId) => ({ purchase_order_id: po.id, order_id: orderId }))
    const { error: linkError } = await supabase.from("purchase_order_orders").insert(links)
    if (linkError) {
      // All or nothing: never leave a purchase order behind when its order links failed
      console.error("[createPurchaseOrder] order links failed:", linkError.message)
      await supabase.from("purchase_order_items").delete().eq("purchase_order_id", po.id)
      await supabase.from("purchase_orders").delete().eq("id", po.id)
      return { error: "Could not link the purchase order to its orders, so nothing was saved. Please try again." }
    }
  }

  // materials.cost_per_unit is the weighted-average cost and only changes when stock is
  // received (see receivePurchaseOrderItem) — raising a PO must not overwrite it.
  revalidateTag("materials", {})
  revalidateTag("bom", {})

  revalidateTag("dashboard", {})
  revalidateTag("purchase_orders", {})
  revalidatePath("/inventory/purchase-orders")

  await logAudit({
    entityType: "purchase_order",
    entityId: po.id,
    entityLabel: po.po_number,
    action: "created",
    newValues: { supplier_id: validated.supplier_id, items },
  })

  return { data: po }
}

const VALID_PO_STATUSES = ["draft", "sent", "partial", "received", "cancelled"] as const

export async function updatePurchaseOrderStatus(id: string, status: string) {
  if (!VALID_PO_STATUSES.includes(status as typeof VALID_PO_STATUSES[number])) {
    return { error: "Invalid status" }
  }

  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: before } = await supabase.from("purchase_orders").select("status").eq("id", id).single()

  const { error } = await supabase
    .from("purchase_orders")
    .update({ status })
    .eq("id", id)

  if (error) return { error: error.message }

  revalidateTag("purchase_orders", {})
  revalidatePath("/inventory/purchase-orders")
  revalidatePath(`/inventory/purchase-orders/${id}`)

  if (status === "sent" && before?.status !== "sent") {
    import("@/lib/purchase-order-email")
      .then(({ emailPurchaseOrderCopy }) => emailPurchaseOrderCopy(id))
      .catch((err) => console.error("[po-email] failed:", err))
  }

  await logAudit({
    entityType: "purchase_order",
    entityId: id,
    action: "status_changed",
    oldValues: { status: before?.status },
    newValues: { status },
  })

  return { success: true }
}

export async function receivePurchaseOrderItem(
  itemId: string,
  _clientQuantityReceived: number,
  poId: string,
  receivedNow: number,
  orderId?: string | null,
  billNo?: string,
  varianceApprovalId?: string
) {
  const supabase = await createClient()
  const admin = createAdminClient()
  let quantityReceived: number

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  if (!Number.isFinite(receivedNow) || receivedNow < 0) {
    return { error: "Enter a valid quantity to receive." }
  }
  if (receivedNow > 0 && !billNo?.trim()) {
    return { error: "Enter the supplier's bill number before receiving stock." }
  }

  // Never trust the browser's running total (stale tab / double click): re-read from the database.
  const { data: current, error: currentError } = await supabase
    .from("purchase_order_items")
    .select("quantity_ordered, quantity_received, purchase_order_id, ib_plate_price, receipt_completed, material:materials(circle_type)")
    .eq("id", itemId)
    .single()
  if (currentError || !current) return { error: currentError?.message ?? "Purchase order item not found." }
  if (current.purchase_order_id !== poId) return { error: "This item does not belong to that purchase order." }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const currentMaterial = (Array.isArray(current.material) ? current.material[0] : current.material) as any
  const isCircleReceipt = !!currentMaterial?.circle_type
  if (isCircleReceipt && !Number.isInteger(receivedNow)) {
    return { error: "Circle receipts must be entered as whole pieces." }
  }

  if (receivedNow > 0) {
    const { data: poState } = await supabase
      .from("purchase_orders")
      .select("status, approval_status")
      .eq("id", poId)
      .single()
    if (poState?.status === "cancelled") return { error: "This purchase order is cancelled." }
    if (poState?.approval_status && poState.approval_status !== "approved") {
      return { error: "This purchase order has not been approved yet." }
    }
    const pending = Number(current.quantity_ordered) - Number(current.quantity_received)
    if (!isCircleReceipt && receivedNow > pending + 1e-9) {
      return { error: `Only ${pending} is still pending on this item — refresh the page and try again.` }
    }
    quantityReceived = Number(current.quantity_received) + receivedNow

    // A circle's PO piece count is only an estimate derived from kg. The actual
    // count may be higher or lower, but any difference must be approved before
    // stock, invoice and costing records are changed.
    const hasVariance = isCircleReceipt && Math.abs(quantityReceived - Number(current.quantity_ordered)) > 1e-9
    if (hasVariance && !varianceApprovalId) {
      const { data: existing } = await admin
        .from("purchase_order_receipt_approvals")
        .select("id")
        .eq("purchase_order_item_id", itemId)
        .eq("status", "pending")
        .maybeSingle()
      if (existing) {
        return { error: "A quantity-change approval is already pending for this item." }
      }

      const { error: requestError } = await admin
        .from("purchase_order_receipt_approvals")
        .insert({
          purchase_order_id: poId,
          purchase_order_item_id: itemId,
          order_id: orderId || null,
          requested_quantity: receivedNow,
          current_received: Number(current.quantity_received),
          expected_quantity: Number(current.quantity_ordered),
          bill_no: billNo!.trim(),
          requested_by: user.id,
        })
      if (requestError) return { error: requestError.message }

      revalidateTag("purchase_orders", {})
      revalidatePath("/inventory/approvals")
      revalidatePath(`/inventory/purchase-orders/${poId}`)
      return { success: true, approval_required: true }
    }

    if (varianceApprovalId) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("auth_id", user.id)
        .maybeSingle()
      if (profile?.role !== "admin") return { error: "Only an admin can approve a changed receipt quantity." }

      const { data: approval, error: approvalError } = await admin
        .from("purchase_order_receipt_approvals")
        .select("id, purchase_order_id, purchase_order_item_id, requested_quantity, current_received, bill_no, status")
        .eq("id", varianceApprovalId)
        .single()
      if (approvalError || !approval) return { error: "Quantity-change approval was not found." }
      if (
        approval.status !== "pending" ||
        approval.purchase_order_id !== poId ||
        approval.purchase_order_item_id !== itemId ||
        Number(approval.requested_quantity) !== receivedNow ||
        Number(approval.current_received) !== Number(current.quantity_received) ||
        approval.bill_no !== billNo!.trim()
      ) {
        return { error: "This quantity-change approval is no longer valid. Please request it again." }
      }
    }
  } else {
    quantityReceived = Number(current.quantity_received)
  }

  // Update the received quantity
  const { data: item, error: itemError } = await supabase
    .from("purchase_order_items")
    .update({
      quantity_received: quantityReceived,
      receipt_completed: isCircleReceipt
        ? Boolean(varianceApprovalId) || Math.abs(quantityReceived - Number(current.quantity_ordered)) <= 1e-9
        : current.receipt_completed,
    })
    .eq("id", itemId)
    .select("*, material:materials(id, name, current_stock, cost_per_unit, circle_type)")
    .single()

  if (itemError) return { error: itemError.message }

  // Put the received quantity back if a later step fails, so the PO never claims stock that wasn't booked.
  const undoReceived = async () => {
    await admin
      .from("purchase_order_items")
      .update({ quantity_received: current.quantity_received, receipt_completed: current.receipt_completed })
      .eq("id", itemId)
    await syncExactPurchaseOrderTotal(poId)
  }

  const totalError = await syncExactPurchaseOrderTotal(poId)
  if (totalError) {
    await undoReceived()
    return { error: `Could not update the purchase order total: ${totalError}` }
  }

  // Attribute this receipt to a linked customer order, if the caller specified one.
  if (receivedNow > 0) {
    const { error: receiptError } = await supabase.from("purchase_order_receipts").insert({
      purchase_order_item_id: itemId,
      order_id: orderId || null,
      quantity: receivedNow,
      bill_no: billNo!.trim(),
    })
    if (receiptError) {
      await undoReceived()
      return { error: receiptError.message }
    }
  }

  if (receivedNow > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mat = Array.isArray(item.material) ? item.material[0] : item.material as any
    const unitPrice: number = item.unit_price ?? 0
    const existingStock: number = mat?.current_stock ?? 0
    const existingCost: number = mat?.cost_per_unit ?? 0

    // Weighted average cost — uses only what arrived in this receipt, not the cumulative total.
    const totalQty = existingStock + receivedNow
    const newAvgCost = totalQty > 0
      ? (existingStock * existingCost + receivedNow * unitPrice) / totalQty
      : unitPrice

    // 1. Stock transaction
    const { error: txnError } = await supabase
      .from("stock_transactions")
      .insert({
        material_id: item.material_id,
        type: "purchase_in",
        quantity: receivedNow,
        reference_type: "purchase_order",
        reference_id: poId,
        notes: `Received from PO`,
      })
    if (txnError) {
      await admin.from("purchase_order_receipts").delete().eq("purchase_order_item_id", itemId).eq("bill_no", billNo!.trim()).eq("quantity", receivedNow)
      await undoReceived()
      return { error: txnError.message }
    }

    // 2. FIFO batch record
    const { error: batchError } = await admin.from("stock_batches").insert({
      material_id: item.material_id,
      quantity_remaining: receivedNow,
      unit_cost: unitPrice,
      purchase_order_id: poId,
    })
    if (batchError) console.error("[receive] stock batch insert failed:", batchError.message)

    // 3. Update weighted average cost on the material
    const { error: costError } = await admin
      .from("materials")
      .update({ cost_per_unit: Math.round(newAvgCost * 100) / 100 })
      .eq("id", item.material_id)
    if (costError) console.error("[receive] cost update failed:", costError.message)

    // 4. Record this receipt against a payable — find-or-create a purchase
    // invoice for this supplier + bill number (regardless of which PO —
    // one supplier bill can cover receipts from more than one PO), so it
    // shows up in Payables right away instead of waiting on a separate
    // manual invoice entry.
    const trimmedBillNo = billNo!.trim()
    const { data: poRow } = await admin
      .from("purchase_orders")
      .select("supplier_name, supplier_id, tax_rate, payment_terms")
      .eq("id", poId)
      .single()
    const supplierName = poRow?.supplier_name ?? "Unknown Supplier"

    const { data: existingInvoice } = await admin
      .from("purchase_invoices")
      .select("id")
      .ilike("supplier_name", supplierName)
      .eq("invoice_number", trimmedBillNo)
      .maybeSingle()

    let invoiceId: string | null = existingInvoice?.id ?? null
    if (!invoiceId) {
      const invoiceDate = todayIST()

      const { data: newInvoice, error: invError } = await admin
        .from("purchase_invoices")
        .insert({
          purchase_order_id: poId,
          supplier_name: supplierName,
          invoice_number: trimmedBillNo,
          tax_rate: poRow?.tax_rate ?? 0,
          invoice_date: invoiceDate,
          due_date: billDueDateFromToday(poRow?.payment_terms),
          status: "received",
        })
        .select("id")
        .single()
      if (invError) return { error: invError.message }
      invoiceId = newInvoice.id
    }

    await admin.from("purchase_invoice_items").insert({
      purchase_invoice_id: invoiceId,
      description: mat?.name ?? "Material",
      quantity: receivedNow,
      unit_price: unitPrice,
      is_ib_circle: mat?.circle_type === "ib",
      ib_plate_price: mat?.circle_type === "ib" ? item.ib_plate_price : null,
    })
  }

  // Check if all items are fully received
  const { data: allItems } = await supabase
    .from("purchase_order_items")
    .select("quantity_ordered, quantity_received, receipt_completed")
    .eq("purchase_order_id", poId)

  if (allItems) {
    const allReceived = allItems.every(
      (i) => i.receipt_completed || i.quantity_received >= i.quantity_ordered
    )
    const someReceived = allItems.some((i) => i.quantity_received > 0)

    if (allReceived) {
      await supabase
        .from("purchase_orders")
        .update({ status: "received" })
        .eq("id", poId)
    } else if (someReceived) {
      await supabase
        .from("purchase_orders")
        .update({ status: "partial" })
        .eq("id", poId)
    }
  }

  revalidateTag("materials", {})
  revalidateTag("dashboard", {})
  revalidateTag("purchase_orders", {})
  revalidateTag("finance", {})
  revalidatePath("/inventory/purchase-orders")
  revalidatePath(`/inventory/purchase-orders/${poId}`)
  revalidatePath("/inventory")
  revalidatePath("/finance/payables")
  revalidatePath("/finance/purchases")

  if (receivedNow > 0) {
    await logAudit({
      entityType: "purchase_order",
      entityId: poId,
      action: "updated",
      newValues: { received_item_id: itemId, received_now: receivedNow, bill_no: billNo },
    })
  }

  return { success: true }
}

// ==================== Receipt quantity-change approval ====================

export async function getReceiptVarianceApprovals(status: "pending" | "approved" | "rejected" = "pending") {
  const auth = await requireAdmin()
  if ("error" in auth) return { data: [], error: auth.error }

  const admin = createAdminClient()
  const { data, error } = await admin
    .from("purchase_order_receipt_approvals")
    .select(`
      *,
      purchase_order:purchase_orders(id, po_number, supplier_name),
      item:purchase_order_items(id, quantity_ordered, quantity_received, material:materials(name, sku))
    `)
    .eq("status", status)
    .order("created_at", { ascending: false })

  return { data: data ?? [], error: error?.message }
}

export async function approveReceiptVariance(id: string, notes?: string) {
  const auth = await requireAdmin()
  if ("error" in auth) return { error: auth.error }

  const admin = createAdminClient()
  const { data: request, error } = await admin
    .from("purchase_order_receipt_approvals")
    .select("*")
    .eq("id", id)
    .single()
  if (error || !request) return { error: error?.message ?? "Approval request not found." }
  if (request.status !== "pending") return { error: "This approval request has already been handled." }

  const result = await receivePurchaseOrderItem(
    request.purchase_order_item_id,
    Number(request.current_received) + Number(request.requested_quantity),
    request.purchase_order_id,
    Number(request.requested_quantity),
    request.order_id,
    request.bill_no,
    request.id
  )
  if ("error" in result && result.error) return result

  const { error: updateError } = await admin
    .from("purchase_order_receipt_approvals")
    .update({
      status: "approved",
      reviewed_by: auth.userId,
      reviewed_at: new Date().toISOString(),
      review_notes: notes || null,
    })
    .eq("id", id)
    .eq("status", "pending")
  if (updateError) return { error: updateError.message }

  revalidatePath("/inventory/approvals")
  await logAudit({
    entityType: "purchase_order",
    entityId: request.purchase_order_id,
    action: "approved",
    newValues: { receipt_variance_approval_id: id, actual_received: request.requested_quantity, notes },
  })
  return { success: true }
}

export async function rejectReceiptVariance(id: string, notes?: string) {
  const auth = await requireAdmin()
  if ("error" in auth) return { error: auth.error }

  const admin = createAdminClient()
  const { data: request, error: requestError } = await admin
    .from("purchase_order_receipt_approvals")
    .select("purchase_order_id, status")
    .eq("id", id)
    .single()
  if (requestError || !request) return { error: requestError?.message ?? "Approval request not found." }
  if (request.status !== "pending") return { error: "This approval request has already been handled." }

  const { error } = await admin
    .from("purchase_order_receipt_approvals")
    .update({
      status: "rejected",
      reviewed_by: auth.userId,
      reviewed_at: new Date().toISOString(),
      review_notes: notes || null,
    })
    .eq("id", id)
    .eq("status", "pending")
  if (error) return { error: error.message }

  revalidateTag("purchase_orders", {})
  revalidatePath("/inventory/approvals")
  revalidatePath(`/inventory/purchase-orders/${request.purchase_order_id}`)
  await logAudit({
    entityType: "purchase_order",
    entityId: request.purchase_order_id,
    action: "rejected",
    newValues: { receipt_variance_approval_id: id, notes },
  })
  return { success: true }
}

// ==================== PO Approval (admin only) ====================

export async function approvePurchaseOrder(id: string, notes?: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: profile } = await supabase
    .from("profiles").select("role").eq("auth_id", user.id).maybeSingle()
  if (profile?.role !== "admin") return { error: "Forbidden: admin only" }

  const { error } = await supabase
    .from("purchase_orders")
    .update({
      approval_status: "approved",
      approved_by: user.id,
      approved_at: new Date().toISOString(),
      approval_notes: notes || null,
    })
    .eq("id", id)

  if (error) return { error: error.message }

  revalidateTag("purchase_orders", {})
  revalidatePath("/inventory/purchase-orders")
  revalidatePath(`/inventory/purchase-orders/${id}`)

  await logAudit({
    entityType: "purchase_order",
    entityId: id,
    action: "approved",
    newValues: { notes },
  })

  return { success: true }
}

export async function rejectPurchaseOrder(id: string, notes?: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: profile } = await supabase
    .from("profiles").select("role").eq("auth_id", user.id).maybeSingle()
  if (profile?.role !== "admin") return { error: "Forbidden: admin only" }

  const { error } = await supabase
    .from("purchase_orders")
    .update({
      approval_status: "rejected",
      approved_by: user.id,
      approved_at: new Date().toISOString(),
      approval_notes: notes || null,
    })
    .eq("id", id)

  if (error) return { error: error.message }

  revalidateTag("purchase_orders", {})
  revalidatePath("/inventory/purchase-orders")
  revalidatePath(`/inventory/purchase-orders/${id}`)

  await logAudit({
    entityType: "purchase_order",
    entityId: id,
    action: "rejected",
    newValues: { notes },
  })

  return { success: true }
}

// ==================== Global Stock History ====================

export async function getAllStockTransactions(filters?: { type?: string; materialId?: string }) {
  return unstable_cache(
    async () => {
      const supabase = createAdminClient()
      let query = supabase
        .from("stock_transactions")
        .select(`
          *,
          material:materials(id, name, sku, unit)
        `)
        .order("created_at", { ascending: false })
        .limit(200)

      if (filters?.type) query = query.eq("type", filters.type)
      if (filters?.materialId) query = query.eq("material_id", filters.materialId)

      const { data, error } = await query
      if (error) throw new Error(error.message)

      return (data ?? []).map((t: any) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
        ...t,
        material: Array.isArray(t.material) ? t.material[0] ?? null : t.material,
      }))
    },
    [`all-stock-transactions-${filters?.type ?? "all"}-${filters?.materialId ?? "all"}`],
    { tags: ["stock_transactions"], revalidate: 60 }
  )()
}

export async function deletePurchaseOrder(id: string) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase.from("purchase_orders").delete().eq("id", id)

  if (error) return { error: error.message }

  revalidateTag("purchase_orders", {})
  revalidatePath("/inventory/purchase-orders")

  await logAudit({ entityType: "purchase_order", entityId: id, action: "deleted" })

  return { success: true }
}
