import { test } from "node:test"
import assert from "node:assert/strict"

import { todayIST, formatDate, pluralize } from "@/lib/utils"

// IST = UTC+5:30. Instants are given in UTC so the test does not depend on the machine's time zone.
test("business date is the Indian calendar day, not the UTC day", () => {
  assert.equal(todayIST(new Date("2026-12-10T18:29:00Z")), "2026-12-10") // 23:59 IST
  assert.equal(todayIST(new Date("2026-12-10T18:30:00Z")), "2026-12-11") // 00:00 IST
  assert.equal(todayIST(new Date("2026-12-10T23:59:00Z")), "2026-12-11") // 05:29 IST
  assert.equal(todayIST(new Date("2026-12-11T00:00:00Z")), "2026-12-11") // 05:30 IST
})

test("month and year boundaries roll over at midnight IST", () => {
  assert.equal(todayIST(new Date("2026-12-31T18:29:00Z")), "2026-12-31")
  assert.equal(todayIST(new Date("2026-12-31T18:30:00Z")), "2027-01-01")
  assert.equal(todayIST(new Date("2028-02-28T18:30:00Z")), "2028-02-29") // leap day
})

test("timestamps show the Indian date and date-only values never shift", () => {
  assert.equal(formatDate("2026-12-10T19:00:00Z"), "11 Dec 2026") // 00:30 IST next day
  assert.equal(formatDate("2026-12-10T18:00:00Z"), "10 Dec 2026") // 23:30 IST
  assert.equal(formatDate("2026-12-10"), "10 Dec 2026")
  assert.equal(formatDate("2027-01-01"), "1 Jan 2027")
})

test("pluralize handles zero, one and many", () => {
  assert.equal(pluralize(0, "unit"), "0 units")
  assert.equal(pluralize(1, "unit"), "1 unit")
  assert.equal(pluralize(1200, "item"), "1,200 items")
  assert.equal(pluralize(2, "box", "boxes"), "2 boxes")
})

import { formatCurrency, roundMoney } from "@/lib/utils"

test("money: no float noise, paise kept, whole rupees stay clean", () => {
  assert.equal(roundMoney(0.1 + 0.2), 0.3)
  assert.equal(formatCurrency(425.3), "₹425.30")
  assert.equal(formatCurrency(1250), "₹1,250")
  assert.equal(formatCurrency(1234.5600000000002), "₹1,234.56")
  assert.equal(formatCurrency(-12.5), "-₹12.50")
})
