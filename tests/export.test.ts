import { test } from "node:test"
import assert from "node:assert/strict"

import { arrayToCSV, csvField } from "@/lib/export"

test("CSV fields double quotes (RFC 4180), never backslash-escape", () => {
  assert.equal(csvField('5" pan'), '"5"" pan"')
  assert.equal(csvField(null), '""')
  assert.equal(csvField(425.3), '"425.3"')
})

test("text that a spreadsheet would run as a formula is neutralised; plain numbers are untouched", () => {
  assert.equal(csvField("=HYPERLINK(\"x\")"), '"\'=HYPERLINK(""x"")"')
  assert.equal(csvField("@cmd"), '"\'@cmd"')
  assert.equal(csvField("-12.50"), '"-12.50"')
  assert.equal(csvField(-12.5), '"-12.5"')
})

test("rows and header line up", () => {
  const csv = arrayToCSV([{ a: "x,y", b: 2 }], [{ key: "a", label: "A" }, { key: "b", label: "B" }])
  assert.equal(csv, '"A","B"\n"x,y","2"')
})
