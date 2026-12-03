import { test } from "node:test"
import assert from "node:assert/strict"

import { calculateCircleWeight, CIRCLE_WEIGHT_FACTOR } from "@/lib/circle-calc"
import { circleLineFromKg, circleWeightFor, effectiveCostPerUnit, ibCircleUnitPrice, isCircleMaterial, stockValue } from "@/lib/costing"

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
