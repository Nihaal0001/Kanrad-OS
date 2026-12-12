import { bomQtyInStockUnit, type CircleCostable } from "@/lib/costing"

export interface BomStockMaterial extends CircleCostable {
  id: string
  sku: string
  name: string
  unit: string
  current_stock: number
}

export interface BomStockLine {
  material_id: string
  qty_required: number
  wastage_pct: number
  unit: string
  material: BomStockMaterial | null
}

/** Combine repeated BOM materials and compare demand with stock in each material's actual stock unit. */
export function planBomInventory(lines: BomStockLine[], plannedUnits: number) {
  const units = Number.isFinite(plannedUnits) ? Math.max(0, Math.floor(plannedUnits)) : 0
  const byMaterial = new Map<string, {
    id: string
    name: string
    sku: string
    unit: string
    required: number
    current: number | null
    shortage: number | null
  }>()

  for (const line of lines) {
    const material = line.material
    const id = material?.id ?? line.material_id
    const needed = bomQtyInStockUnit(
      Math.max(0, line.qty_required) * (1 + Math.max(0, line.wastage_pct ?? 0) / 100) * units,
      material,
      line.unit
    )
    const current = material && Number.isFinite(material.current_stock) ? material.current_stock : null
    const existing = byMaterial.get(id)
    if (existing) {
      existing.required += needed
      continue
    }
    byMaterial.set(id, {
      id,
      name: material?.name ?? "Missing material",
      sku: material?.sku ?? "—",
      unit: material?.unit ?? line.unit,
      required: needed,
      current,
      shortage: null,
    })
  }

  return [...byMaterial.values()].map((row) => ({
    ...row,
    shortage: row.current === null ? null : Math.max(0, row.required - row.current),
  }))
}
