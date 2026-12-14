import { test } from "node:test"
import assert from "node:assert/strict"

import { decideClaim } from "@/lib/idempotency-state"

const NOW = Date.parse("2026-12-11T10:00:00Z")
const ago = (s: number) => new Date(NOW - s * 1000).toISOString()

test("completed: hand back the stored result, never run again", () => {
  assert.equal(decideClaim({ status: "completed", updated_at: ago(5000) }, NOW, 120), "return-result")
})
test("in_progress and fresh: say still processing, never 'saved'", () => {
  assert.equal(decideClaim({ status: "in_progress", updated_at: ago(10) }, NOW, 120), "processing")
})
test("stale claims require review and never automatically replay a possibly committed write", () => {
  assert.equal(decideClaim({ status: "in_progress", updated_at: ago(121) }, NOW, 120), "review")
  assert.equal(decideClaim({ status: "in_progress", updated_at: ago(120) }, NOW, 120), "review")
  assert.equal(decideClaim({ status: "in_progress", updated_at: "invalid" }, NOW, 120), "review")
})
test("failed: retry with the same ID is allowed immediately", () => {
  assert.equal(decideClaim({ status: "failed", updated_at: ago(1) }, NOW, 120), "takeover")
})
