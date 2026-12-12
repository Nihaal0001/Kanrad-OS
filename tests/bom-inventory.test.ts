import { test } from "node:test"
import assert from "node:assert/strict"

import { planBomInventory } from "@/lib/bom-inventory"

const material = { id: "circle", sku: "AL265X3", name: "265X3", unit: "pcs", current_stock: 100, cost_per_unit: 50, circle_type: "non_ib" as const }

test("BOM plan multiplies by finished units, includes wastage, and combines duplicate materials", () => {
  const rows = planBomInventory([
    { material_id: "circle", qty_required: 2, wastage_pct: 10, unit: "pcs", material },
    { material_id: "circle", qty_required: 1, wastage_pct: 0, unit: "pcs", material },
  ], 40)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].unit, "pcs")
  assert.equal(rows[0].required, 128)
  assert.equal(rows[0].current, 100)
  assert.equal(rows[0].shortage, 28)
})

test("BOM plan converts piece demand to kg only for materials actually stocked in kg", () => {
  const rows = planBomInventory([{
    material_id: "legacy-circle", qty_required: 2, wastage_pct: 0, unit: "pcs",
    material: { ...material, id: "legacy-circle", name: "Legacy circle", unit: "kg", current_stock: 4, weight_kg: 0.5 },
  }], 5)
  assert.equal(rows[0].required, 5)
  assert.equal(rows[0].unit, "kg")
  assert.equal(rows[0].shortage, 1)
})

test("BOM plan reports missing material stock as unknown, not zero", () => {
  const rows = planBomInventory([{ material_id: "missing", qty_required: 2, wastage_pct: 0, unit: "pcs", material: null }], 5)
  assert.equal(rows[0].required, 10)
  assert.equal(rows[0].current, null)
  assert.equal(rows[0].shortage, null)
})
