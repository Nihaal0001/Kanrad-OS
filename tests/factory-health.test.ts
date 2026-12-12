import { test } from "node:test"
import assert from "node:assert/strict"

import { calculateFactoryHealth } from "@/lib/factory-health"

test("factory health uses real on-time orders and above-minimum materials", () => {
  assert.deepEqual(calculateFactoryHealth({
    activeOrders: 10, overdueOrders: 2,
    activeMaterials: 20, lowStockMaterials: 5,
    includeOrders: true, includeInventory: true,
  }), { score: 78, orderScore: 80, stockScore: 75 })
})

test("factory health never invents a score when no data is available", () => {
  assert.deepEqual(calculateFactoryHealth({
    activeOrders: 0, overdueOrders: 0,
    activeMaterials: 0, lowStockMaterials: 0,
    includeOrders: true, includeInventory: true,
  }), { score: null, orderScore: null, stockScore: null })
})

test("factory health only includes sections the user can access", () => {
  assert.deepEqual(calculateFactoryHealth({
    activeOrders: 10, overdueOrders: 2,
    activeMaterials: 20, lowStockMaterials: 5,
    includeOrders: false, includeInventory: true,
  }), { score: 75, orderScore: null, stockScore: 75 })
})
