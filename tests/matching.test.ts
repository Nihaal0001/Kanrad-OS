import { test } from "node:test"
import assert from "node:assert/strict"

import { matchProduct, rankCustomer } from "@/lib/order-photo-match"
import { detectDirection } from "@/lib/ai/bill-scan"

const materials = [
  { id: "1", sku: "PK-001", name: "Carton Box 12 inch" },
  { id: "2", sku: "PK-002", name: "Carton Box 14 inch" },
  { id: "3", sku: "AL-1", name: "Aluminium Handle" },
]

test("an exact code is trusted", () => {
  const m = matchProduct({ code: "pk-001", name: "Carton Box 12 inch" }, materials)
  assert.equal(m.status, "matched")
  assert.equal(m.productId, "1")
  assert.equal(m.method, "code")
})

test("a valid code whose written name disagrees is not trusted blindly", () => {
  const m = matchProduct({ code: "PK-001", name: "Steel Rivet" }, materials)
  assert.equal(m.status, "suggested")
})

test("a wrong code falls back to the exact name", () => {
  const m = matchProduct({ code: "X-99", name: "Carton Box 12 inch" }, materials)
  assert.equal(m.status, "matched")
  assert.equal(m.productId, "1")
  assert.equal(m.method, "name")
})

test("a near name is only suggested and never auto-matched", () => {
  const m = matchProduct({ code: "", name: "Carton Box 12" }, materials)
  assert.notEqual(m.status, "matched")
  assert.equal(m.candidates[0].id, "1")
})

test("different sizes are not confused", () => {
  const m = matchProduct({ code: "", name: "Carton Box 14 inch" }, materials)
  assert.equal(m.productId, "2")
})

test("unknown items stay unmatched", () => {
  const m = matchProduct({ code: "ZZ-1", name: "Steel Rivet" }, materials)
  assert.equal(m.status, "unmatched")
  assert.equal(m.productId, null)
})

test("customer ranking needs a clear winner", () => {
  const customers = [
    { id: "a", name: "Deepam", company: "Deepam Industries" },
    { id: "b", name: "Maple", company: null },
  ]
  assert.equal(rankCustomer("Maple", customers), "b")
  assert.equal(rankCustomer("", customers), null)
  assert.equal(rankCustomer("Nobody Ltd", customers), null)
})

test("bill direction: purchase, sale, or unknown — never a guess", () => {
  const own = ["kanrad"]
  assert.equal(detectDirection("Shree Metals", "Kanrad Industries Pvt Ltd", own), "purchase")
  assert.equal(detectDirection("Kanrad Industries", "ABC Stores", own), "sales")
  assert.equal(detectDirection("A", "B", own), "unknown")
  assert.equal(detectDirection("Kanrad Industries", "Kanrad Cookers", own), "unknown") // both sides us
  assert.equal(detectDirection("Shree Metals", "ABC Stores", own), "unknown")
})

test("GSTIN decides the side before names do", () => {
  const own = ["kanrad"]
  const gst = { ownGstins: ["29ABCDE1234F1Z5"] }
  assert.equal(detectDirection("Shree Metals", "Unrelated Name", own, { ...gst, sellerGst: "27AAAAA0000A1Z5", buyerGst: "29abcde1234f1z5" }), "purchase")
  assert.equal(detectDirection("Unrelated", "ABC Stores", own, { ...gst, sellerGst: "29ABCDE1234F1Z5", buyerGst: "27AAAAA0000A1Z5" }), "sales")
  assert.equal(detectDirection("A", "B", own, { ...gst, sellerGst: "29ABCDE1234F1Z5", buyerGst: "29ABCDE1234F1Z5" }), "unknown")
  assert.equal(detectDirection("Shree Metals", "Kanrad Industries", own, { ...gst, sellerGst: "", buyerGst: "" }), "purchase") // falls back to names
})
