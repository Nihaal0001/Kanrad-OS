import { test } from "node:test"
import assert from "node:assert/strict"
import { fgOpeningSchema, parseFgOpeningRows } from "../src/lib/validators/fg-opening"

const base = { request_id: "83d0414a-a596-49e7-8886-d0e0c36fe308", entry_date: "2026-12-18", source: "Physical stock register" }
test("opening parser preserves punctuation, zero stock and three decimal places", () => {
  const rows = parseFgOpeningRows("KAN072\tF. Tawa 250 (I/B), Classic\tKreme\t0\nFG-002\tPan\tOther\t1.125")
  assert.equal(rows[0].quantity, 0)
  assert.equal(rows[0].item_name, "F. Tawa 250 (I/B), Classic")
  assert.ok(fgOpeningSchema.safeParse({ ...base, rows }).success)
  assert.equal(parseFgOpeningRows("VG ELEC FP240 VIVEK\tELEC FRY PAN 240\tVGAURD\t240")[0].sku, "VG ELEC FP240 VIVEK")
})
test("missing/ambiguous/negative quantities never silently become zero", () => {
  for (const qty of ["", "—", "-1", "1,000", "12?", "Infinity", "1.0001"]) {
    assert.throws(() => parseFgOpeningRows(`FG-1\tPan\tKreme\t${qty}`))
  }
})
test("duplicate SKU is case insensitive and empty/oversized batches fail", () => {
  const row = { sku: "KAN072", item_name: "Pan", brand: "Kreme", quantity: 1 }
  for (const rows of [[], [row, { ...row, sku: "kan072" }], Array(201).fill(row)]) {
    assert.equal(fgOpeningSchema.safeParse({ ...base, rows }).success, false)
  }
})
test("validate date, id, source and quantity at the server boundary", () => {
  const rows = [{ sku: "FG-1", item_name: "Pan", brand: "Kreme", quantity: 0 }]
  for (const change of [{ entry_date: "2026-02-30" }, { request_id: "bad" }, { source: " " }, { rows: [{ ...rows[0], quantity: NaN }] }, { rows: [{ ...rows[0], quantity: -1 }] }]) {
    assert.equal(fgOpeningSchema.safeParse({ ...base, rows, ...change }).success, false)
  }
})
