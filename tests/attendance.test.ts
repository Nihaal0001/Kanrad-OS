import { test } from "node:test"
import assert from "node:assert/strict"

import { calculateOvertime, workingDaysInMonth } from "@/lib/attendance-ot"
import { haversineDistance } from "@/lib/geo"

test("no punch times means nothing to compute", () => {
  assert.equal(calculateOvertime("male", null, "17:00"), null)
  assert.equal(calculateOvertime("male", "08:00", undefined), null)
})

test("being late is counted in minutes and is not overtime", () => {
  const r = calculateOvertime("male", "08:20", "17:00")!
  assert.equal(r.lateMinutes, 20)
  assert.equal(r.overtimeHours, 0)
})

test("staying past shift end is overtime", () => {
  const r = calculateOvertime("male", "08:00", "19:30")!
  assert.ok(r.overtimeHours > 0)
  assert.equal(r.lateMinutes, 0)
})

test("working days exclude Sundays (Dec 2026 has 31 days, 4 Sundays)", () => {
  assert.equal(workingDaysInMonth(2026, 11), 27)
})

test("distance: zero for the same point, about 111 km per degree of latitude", () => {
  assert.equal(haversineDistance(20, 85, 20, 85), 0)
  const d = haversineDistance(20, 85, 21, 85)
  assert.ok(d > 110_000 && d < 112_500, `got ${d}`)
})
