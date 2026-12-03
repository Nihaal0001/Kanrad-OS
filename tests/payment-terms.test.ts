import { test } from "node:test"
import assert from "node:assert/strict"

import { addDaysISO, billDueDateFromToday, BILL_PAYMENT_DAYS, todayIST } from "@/lib/payment-terms"

test("bills are due 45 days after entry by default", () => {
  assert.equal(BILL_PAYMENT_DAYS, 45)
  assert.equal(billDueDateFromToday(), addDaysISO(todayIST(), 45))
  assert.equal(billDueDateFromToday(null), addDaysISO(todayIST(), 45))
})

test("PO payment terms override the default", () => {
  assert.equal(billDueDateFromToday(20), addDaysISO(todayIST(), 20))
  assert.equal(billDueDateFromToday(0), todayIST())
})

test("date maths crosses month and year ends and leap days", () => {
  assert.equal(addDaysISO("2026-12-03", 45), "2027-01-17")
  assert.equal(addDaysISO("2026-12-31", 1), "2027-01-01")
  assert.equal(addDaysISO("2028-02-28", 1), "2028-02-29")
  assert.equal(addDaysISO("2027-02-28", 1), "2027-03-01")
})

test("today in India is a plain YYYY-MM-DD date", () => {
  assert.match(todayIST(), /^\d{4}-\d{2}-\d{2}$/)
})
