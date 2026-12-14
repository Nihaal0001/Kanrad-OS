"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { unstable_cache } from "@/lib/portal/cache"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  bomSchema,
  productCostingDefaultsSchema,
  type BomFormData,
  type ProductCostingDefaultsFormData,
} from "@/lib/validators/bom"
import { logAudit } from "@/actions/audit"
import { bomUnitCost } from "@/lib/costing"

export const getProducts = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("bom_headers")
      .select(`
        *,
        bom_items(
          id, material_id, qty_required, unit, wastage_pct,
          material:materials(id, name, sku, cost_per_unit, item_price, unit, current_stock, weight_kg, circle_type, diameter_mm, thickness_mm, category:material_categories(name))
        )
      `)
      .eq("is_active", true)
      .order("product_name", { ascending: true })

    if (error) throw new Error(error.message)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (data ?? []).map((bom: any) => {
      const items = (bom.bom_items ?? []).map((item: any) => {
        const material = Array.isArray(item.material) ? item.material[0] ?? null : item.material
        const category = material ? (Array.isArray(material.category) ? material.category[0] ?? null : material.category) : null
        return { ...item, material: material ? { ...material, category_name: category?.name ?? null } : null }
      })
      const materialCost = items.reduce((sum: number, item: any) => {
        const costPerUnit = bomUnitCost(item.material, item.unit)
        const effective = item.qty_required * (1 + (item.wastage_pct ?? 0) / 100)
        return sum + effective * costPerUnit
      }, 0)
      return { ...bom, bom_items: items, materialCost }
    })
  },
  ["bom-products"],
  { tags: ["bom", "materials"], revalidate: 60 }
)

export async function getProduct(id: string) {
  return unstable_cache(
    async () => {
      const supabase = createAdminClient()
      const { data, error } = await supabase
        .from("bom_headers")
        .select(`
          *,
          bom_items(
            id, material_id, qty_required, unit, wastage_pct, notes,
            material:materials(id, name, sku, cost_per_unit, item_price, unit, current_stock, weight_kg, circle_type, diameter_mm, thickness_mm, category:material_categories(name))
          )
        `)
        .eq("id", id)
        .single()

      if (error) throw new Error(error.message)

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const items = (data.bom_items ?? []).map((item: any) => {
        const material = Array.isArray(item.material) ? item.material[0] ?? null : item.material
        const category = material ? (Array.isArray(material.category) ? material.category[0] ?? null : material.category) : null
        return { ...item, material: material ? { ...material, category_name: category?.name ?? null } : null }
      })

      return { ...data, bom_items: items }
    },
    [`bom-product-${id}`],
    { tags: ["bom", "materials"], revalidate: 60 }
  )()
}

export async function createProduct(formData: BomFormData) {
  const validated = bomSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  // Duplicate-SKU check and profile lookup are independent — run together
  const [{ data: existing }, { data: profile }] = await Promise.all([
    supabase
      .from("bom_headers")
      .select("id")
      .eq("product_sku", validated.product_sku)
      .eq("is_active", true)
      .maybeSingle(),
    supabase.from("profiles").select("id").eq("auth_id", user.id).maybeSingle(),
  ])

  if (existing) return { error: "A product with this SKU already exists" }

  // Insert BOM header
  const { data: bom, error: bomErr } = await supabase
    .from("bom_headers")
    .insert({
      product_sku: validated.product_sku,
      product_name: validated.product_name,
      brand: validated.brand,
      category: validated.category || null,
      notes: validated.notes || null,
      created_by: profile?.id ?? null,
    })
    .select()
    .single()

  if (bomErr) return { error: bomErr.message }

  // Insert BOM items
  const items = validated.items.map((item) => ({
    bom_id: bom.id,
    material_id: item.material_id,
    qty_required: item.qty_required,
    unit: item.unit,
    wastage_pct: item.wastage_pct ?? 0,
    notes: item.notes || null,
  }))

  const { error: itemsErr } = await supabase.from("bom_items").insert(items)
  if (itemsErr) {
    // Don't leave a header with no items behind (it would block a retry with "SKU already exists")
    await supabase.from("bom_headers").delete().eq("id", bom.id)
    return { error: itemsErr.message }
  }

  revalidateTag("bom", {})
  revalidatePath("/products")
  await logAudit({
    entityType: "product",
    entityId: bom.id,
    entityLabel: `${bom.product_sku} — ${bom.product_name}`,
    action: "created",
  })
  return { data: bom }
}

export async function updateProduct(id: string, formData: BomFormData) {
  const validated = bomSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  // Duplicate-SKU check (exclude self) and a snapshot of the current items, in parallel
  const [{ data: existing }, { data: oldItems }] = await Promise.all([
    supabase
      .from("bom_headers")
      .select("id")
      .eq("product_sku", validated.product_sku)
      .eq("is_active", true)
      .neq("id", id)
      .maybeSingle(),
    supabase
      .from("bom_items")
      .select("bom_id, material_id, qty_required, unit, wastage_pct, notes")
      .eq("bom_id", id),
  ])

  if (existing) return { error: "A product with this SKU already exists" }

  // Update header
  const { error: headerErr } = await supabase
    .from("bom_headers")
    .update({
      product_sku: validated.product_sku,
      product_name: validated.product_name,
      brand: validated.brand,
      category: validated.category || null,
      notes: validated.notes || null,
    })
    .eq("id", id)

  if (headerErr) return { error: headerErr.message }

  // Delete existing items and re-insert
  const { error: deleteErr } = await supabase
    .from("bom_items")
    .delete()
    .eq("bom_id", id)

  if (deleteErr) return { error: deleteErr.message }

  const items = validated.items.map((item) => ({
    bom_id: id,
    material_id: item.material_id,
    qty_required: item.qty_required,
    unit: item.unit,
    wastage_pct: item.wastage_pct ?? 0,
    notes: item.notes || null,
  }))

  const { error: itemsErr } = await supabase.from("bom_items").insert(items)
  if (itemsErr) {
    // Put the previous items back so a failed save never loses the BOM
    if (oldItems && oldItems.length > 0) await supabase.from("bom_items").insert(oldItems)
    return { error: itemsErr.message }
  }

  revalidateTag("bom", {})
  revalidatePath("/products")
  revalidatePath(`/products/${id}`)
  await logAudit({
    entityType: "product",
    entityId: id,
    entityLabel: `${validated.product_sku} — ${validated.product_name}`,
    action: "updated",
  })
  return { success: true }
}

/** Save the Product Costing calculator's labor/overhead/other cost and target
 *  margin as this product's defaults, so they're prefilled next time. */
export async function saveProductCosting(id: string, formData: ProductCostingDefaultsFormData) {
  const validated = productCostingDefaultsSchema.parse(formData)
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { error } = await supabase
    .from("bom_headers")
    .update({
      labor_cost_per_unit: validated.labor_cost_per_unit,
      overhead_cost_per_unit: validated.overhead_cost_per_unit,
      other_cost_per_unit: validated.other_cost_per_unit,
      margin_pct: validated.margin_pct,
    })
    .eq("id", id)

  if (error) return { error: error.message }

  revalidateTag("bom", {})
  revalidatePath("/products/costing")
  return { success: true }
}

export async function deleteProduct(id: string) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  // Soft delete — mark as inactive
  const { error } = await supabase
    .from("bom_headers")
    .update({ is_active: false })
    .eq("id", id)

  if (error) return { error: error.message }

  revalidateTag("bom", {})
  revalidatePath("/products")
  await logAudit({ entityType: "product", entityId: id, action: "deleted" })
  return { success: true }
}

export async function getProductByCostForOrder(bomId: string, quantity: number) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("bom_headers")
    .select(`
      id, product_sku, product_name,
      bom_items(
        id, material_id, qty_required, unit, wastage_pct,
        material:materials(id, name, cost_per_unit, item_price, unit, weight_kg, circle_type, diameter_mm, thickness_mm)
      )
    `)
    .eq("id", bomId)
    .single()

  if (error) return null

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = (data.bom_items ?? []).map((item: any) => ({
    ...item,
    material: Array.isArray(item.material) ? item.material[0] ?? null : item.material,
  }))

  let totalMaterialCost = 0
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const breakdown = items.map((item: any) => {
    const costPerUnit = bomUnitCost(item.material, item.unit)
    const effectiveQty = item.qty_required * (1 + (item.wastage_pct ?? 0) / 100)
    const lineCost = effectiveQty * costPerUnit * quantity
    totalMaterialCost += lineCost
    return {
      materialName: item.material?.name ?? "Unknown",
      qtyPerUnit: item.qty_required,
      wastage: item.wastage_pct,
      effectiveQty,
      costPerUnit,
      totalQty: effectiveQty * quantity,
      lineCost,
    }
  })

  return {
    product: data,
    perUnitMaterialCost: totalMaterialCost / (quantity || 1),
    totalMaterialCost,
    breakdown,
  }
}
