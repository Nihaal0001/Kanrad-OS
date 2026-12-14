import { test } from "node:test"
import assert from "node:assert/strict"

import { calculateCircleWeight, CIRCLE_WEIGHT_FACTOR } from "@/lib/circle-calc"
import { bomUnitCost, circleLineFromKg, circleWeightFor, effectiveCostPerUnit, ibCircleUnitPrice, isCircleMaterial, itemPricePerKg, savedItemPrice, stockValue, circleCostingUnitCost, costingLineAmounts } from "@/lib/costing"

test("circle weight = dia x dia x thickness x factor (non-IB)", () => {
  const w = calculateCircleWeight(272, 2.4, "Nonstick")
  assert.ok(w !== null)
  assert.equal(w, 272 * 272 * 2.4 * CIRCLE_WEIGHT_FACTOR)
  assert.ok(Math.abs(w - 0.3777) < 0.001) // sanity: a 272x2.4 circle is roughly 378 g
})

test("circle weight accepts '240mm' strings and rejects bad input", () => {
  assert.equal(calculateCircleWeight("240mm", "3mm", "Nonstick"), 240 * 240 * 3 * CIRCLE_WEIGHT_FACTOR)
  assert.equal(calculateCircleWeight(0, 3, "x"), null)
  assert.equal(calculateCircleWeight(240, null, "x"), null)
  assert.equal(calculateCircleWeight("abc", 3, "x"), null)
})

test("IB circles never get a weight", () => {
  assert.equal(calculateCircleWeight(272, 2.4, "IB"), null)
})

test("kg-ordered circle line converts to pieces and price per piece", () => {
  const weight = 0.5
  const line = circleLineFromKg(100, 240, weight)
  assert.equal(line.pieces, 200)
  assert.equal(line.unitPrice, 120) // 240/kg x 0.5 kg
  assert.equal(line.lineAmount, 24000) // exact kg x price, not rounded pcs x rounded price
})

test("circle line amount stays exact when pieces round", () => {
  const line = circleLineFromKg(10, 237.5, 0.3777)
  assert.equal(line.pieces, 26) // 10 / 0.3777 = 26.47 -> 26
  assert.equal(line.lineAmount, 2375) // 10 kg x 237.5, independent of the rounded 26 pcs
})

test("IB circle price per piece = weight x rate + plate", () => {
  assert.equal(ibCircleUnitPrice(0.4, 250, 5), 105)
})

test("stock value ignores negative stock and uses average cost", () => {
  assert.equal(stockValue({ current_stock: 10, cost_per_unit: 25.5 }), 255)
  assert.equal(stockValue({ current_stock: -4, cost_per_unit: 25 }), 0)
  assert.equal(effectiveCostPerUnit(null), 0)
  assert.equal(effectiveCostPerUnit({ cost_per_unit: 12.34 }), 12.34)
})

test("a circle is recognised by type or by a NxT name", () => {
  assert.equal(isCircleMaterial({ name: "272X2.4", cost_per_unit: 0 }), true)
  assert.equal(isCircleMaterial({ name: "Carton Box", cost_per_unit: 0 }), false)
  assert.equal(isCircleMaterial({ name: "anything", cost_per_unit: 0, circle_type: "ib" }), true)
  assert.ok(Math.abs((circleWeightFor({ name: "272X2.4", cost_per_unit: 0 }) ?? 0) - 0.3777) < 0.001)
})

test("a saved item price overrides average cost for every current BOM calculation", () => {
  const material = { cost_per_unit: 10, item_price: 25, unit: "pcs" }
  assert.equal(effectiveCostPerUnit(material), 25)
  assert.equal(bomUnitCost(material, "pcs"), 25)
  assert.equal(3 * bomUnitCost(material, "pcs"), 75)
  assert.equal(8 * bomUnitCost(material, "pcs"), 200)
  assert.equal(material.cost_per_unit, 10, "planning must not overwrite valuation cost")
  assert.equal(stockValue({ ...material, current_stock: 4 }), 40)
})

test("blank prices fall back to cost, but an explicit zero is used", () => {
  assert.equal(effectiveCostPerUnit({ cost_per_unit: 10, item_price: null }), 10)
  assert.equal(effectiveCostPerUnit({ cost_per_unit: 10, item_price: 0 }), 0)
  assert.equal(bomUnitCost({ cost_per_unit: 10, item_price: 0 }, "pcs"), 0)
  assert.equal(savedItemPrice({ item_price: Number.NaN }), null)
  assert.equal(savedItemPrice({ item_price: -1 }), null)
  assert.equal(savedItemPrice(undefined), null)
})

test("kg-stocked circle BOMs use the saved kg price with the existing weight conversion", () => {
  const material = { unit: "kg", cost_per_unit: 200, item_price: 300, weight_kg: 0.5 }
  assert.equal(bomUnitCost(material, "pcs"), 150)
  assert.equal(bomUnitCost(material, "kg"), 300)
  assert.equal(itemPricePerKg(material), 300)
})

test("pcs-stocked circles convert a saved piece price to the PO kg rate", () => {
  const material = { unit: "pcs", circle_type: "non_ib" as const, cost_per_unit: 100, item_price: 150, weight_kg: 0.5 }
  const rate = itemPricePerKg(material)!
  assert.equal(rate, 300)
  assert.equal(bomUnitCost(material, "pcs"), 150)
  assert.deepEqual(circleLineFromKg(10, rate, 0.5), { pieces: 20, unitPrice: 150, lineAmount: 3000 })
  assert.equal(itemPricePerKg({ ...material, item_price: null }), null)
  assert.equal(itemPricePerKg({ ...material, weight_kg: null }), null)
})

test("IB plate is subtracted before deriving aluminium rate from a saved piece price", () => {
  const material = { unit: "pcs", circle_type: "ib" as const, cost_per_unit: 90, item_price: 105, weight_kg: 0.4 }
  const rate = itemPricePerKg(material, 5)!
  assert.equal(rate, 250)
  assert.equal(ibCircleUnitPrice(0.4, rate, 5), 105)
  assert.equal(ibCircleUnitPrice(0.4, itemPricePerKg(material, 9)!, 9), 105)
  assert.equal(itemPricePerKg(material, 110), null, "a plate larger than the saved total cannot produce a valid aluminium rate")
  assert.equal(itemPricePerKg({ ...material, item_price: 0 }, 0), 0)
})

test("entered circle kg rate scales with BOM quantity, wastage and selected batch", () => {
  const material = { name: "Alu Circle 263 x 2.9", unit: "pcs", cost_per_unit: 10, item_price: 999 }
  const rate = 388
  const weight = 263 * 263 * 2.9 * CIRCLE_WEIGHT_FACTOR
  const unitCost = circleCostingUnitCost(material, "pcs", rate)!
  assert.equal(unitCost, weight * rate, "the explicitly entered costing rate overrides the saved default")
  const effectiveQty = 2 * 1.05 // two circles per product, with 5% wastage
  const small = costingLineAmounts(effectiveQty, unitCost, 10)
  const large = costingLineAmounts(effectiveQty, unitCost, 100)
  assert.equal(small.batchQuantity, 21)
  assert.ok(Math.abs(small.batchCost - effectiveQty * weight * rate * 10) < 1e-8)
  assert.ok(Math.abs(large.batchCost - small.batchCost * 10) < 1e-8)
  assert.equal(material.item_price, 999)
  assert.equal(material.cost_per_unit, 10)
})

test("kg and pcs circle BOM lines produce the same costing for the same physical quantity", () => {
  const material = { name: "272X2.4", unit: "kg", cost_per_unit: 100, weight_kg: 0.5 }
  const weight = circleWeightFor(material)!
  const fromPieces = costingLineAmounts(2, circleCostingUnitCost(material, "pcs", 300)!, 50)
  const fromKg = costingLineAmounts(2 * weight, circleCostingUnitCost(material, "kg", 300)!, 50)
  assert.ok(Math.abs(fromPieces.batchCost - fromKg.batchCost) < 1e-8)
  const changed = costingLineAmounts(2 * weight, circleCostingUnitCost(material, "kg", 450)!, 50)
  assert.ok(Math.abs(changed.batchCost - fromKg.batchCost * 1.5) < 1e-8)
})

test("circle quote preserves known IB plate cost and scales it with the batch", () => {
  const material = { name: "IB Circle", unit: "pcs", cost_per_unit: 120, circle_type: "ib" as const, weight_kg: 0.4 }
  assert.equal(circleCostingUnitCost(material, "pcs", 250), null, "unknown plate cost must be supplied")
  const unitCost = circleCostingUnitCost(material, "pcs", 250, 5)!
  assert.equal(unitCost, 105)
  assert.equal(costingLineAmounts(1, unitCost, 100).batchCost, 10500)
  assert.equal(circleCostingUnitCost(material, "kg", 250, 5), 262.5)
  assert.equal(circleCostingUnitCost(material, "pcs", 250, 0), 100)
  assert.equal(circleCostingUnitCost(material, "pcs", 250, -1), null)
})

test("circle rate does not reprice other materials and invalid or absent inputs do not become zero costs", () => {
  const material = { name: "Carton", unit: "pcs", cost_per_unit: 20, item_price: 30 }
  assert.equal(circleCostingUnitCost(material, "pcs", 388), null)
  const circle = { ...material, name: "272X2.4" }
  for (const rate of [null, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(circleCostingUnitCost(circle, "pcs", rate), null)
  }
  assert.equal(circleCostingUnitCost({ ...circle, name: "Unknown circle", circle_type: "non_ib" }, "pcs", 388), null)
})

test("batch costs retain full precision rather than multiplying a rounded piece price", () => {
  const material = { name: "272X2.4", unit: "pcs", cost_per_unit: 0 }
  const unitCost = circleCostingUnitCost(material, "pcs", 237.5)!
  const result = costingLineAmounts(1, unitCost, 1000)
  assert.equal(result.batchCost, circleWeightFor(material)! * 237.5 * 1000)
  assert.notEqual(result.batchCost, Math.round(unitCost * 100) / 100 * 1000)
})
