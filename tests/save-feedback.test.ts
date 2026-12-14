import { test } from "node:test"
import assert from "node:assert/strict"
import { runSave, SAVE_UNCONFIRMED, saveFailureMessage, isUncertainSaveError } from "@/lib/save-feedback"

test("a successful save returns its result and always clears busy state", async () => {
  const states: boolean[] = []
  const result = await runSave(async () => ({ data: { id: "record" } }), v => states.push(v), () => assert.fail("unexpected error"))
  assert.deepEqual(result, { data: { id: "record" } })
  assert.deepEqual(states, [true, false])
})

test("network exceptions never confirm or automatically retry the write", async () => {
  const states: boolean[] = [], messages: string[] = []
  let calls = 0
  const result = await runSave(async () => { calls++; throw new TypeError("fetch failed") }, v => states.push(v), v => messages.push(v))
  assert.equal(result, undefined)
  assert.equal(calls, 1)
  assert.deepEqual(states, [true, false])
  assert.deepEqual(messages, [SAVE_UNCONFIRMED])
})

test("validation errors stay visible without a reset or a false success", async () => {
  const result = await runSave(async () => ({ error: "Amount exceeds outstanding" }), () => {}, () => assert.fail())
  assert.deepEqual(result, { error: "Amount exceeds outstanding" })
})

test("session failures explain recovery; unexpected internal details are not shown", () => {
  assert.match(saveFailureMessage(new Error("Not authenticated")), /sign in again/)
  assert.equal(saveFailureMessage(new Error("secret internal details")), SAVE_UNCONFIRMED)
  assert.equal(saveFailureMessage(null), SAVE_UNCONFIRMED)
})

test("returned transport failures are uncertain, while ordinary validation errors remain retryable", () => {
  for (const error of ["TypeError: fetch failed", "Failed to fetch", "Connection reset", "504 Gateway Timeout", "Network error"]) assert.equal(isUncertainSaveError(error), true)
  for (const error of ["Amount must be positive", "Customer is required", "duplicate key value violates unique constraint"]) assert.equal(isUncertainSaveError(error), false)
})
