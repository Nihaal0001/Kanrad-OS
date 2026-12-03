import { test } from "node:test"
import assert from "node:assert/strict"

import { materialSchema, stockAdjustmentSchema } from "@/lib/validators/inventory"
import { purchaseInvoiceSchema } from "@/lib/validators/purchase-invoices"
import { invoiceSchema } from "@/lib/validators/finance"

const goodBill = {
  supplier_name: "Shree Metals",
  tax_rate: 18,
  is_igst: false,
  invoice_date: "2026-12-03",
  items: [{ description: "272X2.4", quantity: 10, unit_price: 25 }],
}

test("a purchase bill needs a supplier and at least one positive line", () => {
  assert.equal(purchaseInvoiceSchema.safeParse(goodBill).success, true)
  assert.equal(purchaseInvoiceSchema.safeParse({ ...goodBill, supplier_name: "" }).success, false)
  assert.equal(purchaseInvoiceSchema.safeParse({ ...goodBill, items: [] }).success, false)
  assert.equal(purchaseInvoiceSchema.safeParse({ ...goodBill, items: [{ description: "x", quantity: 0, unit_price: 5 }] }).success, false)
  assert.equal(purchaseInvoiceSchema.safeParse({ ...goodBill, items: [{ description: "x", quantity: 1, unit_price: -5 }] }).success, false)
  assert.equal(purchaseInvoiceSchema.safeParse({ ...goodBill, tax_rate: 120 }).success, false)
})

test("a sales invoice needs a customer, a date and items", () => {
  const ok = { customer_name: "Maple", tax_rate: 18, reverse_charge: false, is_igst: false, issue_date: "2026-12-03", items: [{ description: "Tawa", quantity: 2, unit_price: 100 }] }
  assert.equal(invoiceSchema.safeParse(ok).success, true)
  assert.equal(invoiceSchema.safeParse({ ...ok, customer_name: "" }).success, false)
  assert.equal(invoiceSchema.safeParse({ ...ok, items: [] }).success, false)
})

test("materials need a code, name and unit; costs cannot be negative", () => {
  const ok = { sku: "AL-1", name: "Handle", unit: "pcs", min_stock_level: 0, cost_per_unit: 5 }
  assert.equal(materialSchema.safeParse(ok).success, true)
  assert.equal(materialSchema.safeParse({ ...ok, sku: "" }).success, false)
  assert.equal(materialSchema.safeParse({ ...ok, cost_per_unit: -1 }).success, false)
  assert.equal(materialSchema.safeParse({ ...ok, circle_type: "weird" }).success, false)
})

test("stock adjustments must be positive and use a known type", () => {
  const ok = { material_id: "m1", type: "purchase_in", quantity: 5 }
  assert.equal(stockAdjustmentSchema.safeParse(ok).success, true)
  assert.equal(stockAdjustmentSchema.safeParse({ ...ok, quantity: 0 }).success, false)
  assert.equal(stockAdjustmentSchema.safeParse({ ...ok, type: "steal" }).success, false)
})
