import { test } from "node:test"
import assert from "node:assert/strict"

import { calculateFactoryHealth } from "@/lib/factory-health"

test("factory health uses real on-time orders and above-minimum materials", () => {
  assert.deepEqual(calculateFactoryHealth({
    activeOrders: 10, overdueOrders: 2,
    activeMaterials: 20, lowStockMaterials: 5,
    productionTargetQty: 100, productionActualQty: 50,
    dueInvoiceTotal: 1000, dueInvoicePaid: 800,
    includeOrders: true, includeProduction: true, includeInventory: true, includeCash: true,
  }), { score: 71, orderScore: 80, productionScore: 50, stockScore: 75, cashScore: 80, measuredCount: 4 })
})

test("factory health never invents a score when no data is available", () => {
  assert.deepEqual(calculateFactoryHealth({
    activeOrders: 0, overdueOrders: 0,
    activeMaterials: 0, lowStockMaterials: 0,
    productionTargetQty: 0, productionActualQty: 0,
    dueInvoiceTotal: 0, dueInvoicePaid: 0,
    includeOrders: true, includeProduction: true, includeInventory: true, includeCash: true,
  }), { score: null, orderScore: null, productionScore: null, stockScore: null, cashScore: null, measuredCount: 0 })
})

test("factory health only includes sections the user can access", () => {
  assert.deepEqual(calculateFactoryHealth({
    activeOrders: 10, overdueOrders: 2,
    activeMaterials: 20, lowStockMaterials: 5,
    productionTargetQty: 100, productionActualQty: 50,
    dueInvoiceTotal: 1000, dueInvoicePaid: 800,
    includeOrders: false, includeProduction: false, includeInventory: true, includeCash: false,
  }), { score: 75, orderScore: null, productionScore: null, stockScore: 75, cashScore: null, measuredCount: 1 })
})

test("production and cash percentages never exceed 100 or fall below zero", () => {
  const health = calculateFactoryHealth({
    activeOrders: 0, overdueOrders: 0,
    activeMaterials: 0, lowStockMaterials: 0,
    productionTargetQty: 100, productionActualQty: 120,
    dueInvoiceTotal: 1000, dueInvoicePaid: -50,
    includeOrders: false, includeProduction: true, includeInventory: false, includeCash: true,
  })
  assert.equal(health.productionScore, 100)
  assert.equal(health.cashScore, 0)
  assert.equal(health.score, 50)
})
