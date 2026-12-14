import { test } from "node:test"
import assert from "node:assert/strict"

import { requestKey, isRequestId } from "@/lib/request-key"
import { submitOnce, requestIdFor, completeRequest } from "@/lib/request-id"

const ID1 = "11111111-1111-4111-8111-111111111111"
const ID2 = "22222222-2222-4222-8222-222222222222"

test("the claim key is person + action + the submission's own request ID", () => {
  assert.equal(requestKey("u1", "createPurchaseOrder", ID1), requestKey("u1", "createPurchaseOrder", ID1))
  assert.notEqual(requestKey("u1", "createPurchaseOrder", ID1), requestKey("u1", "createPurchaseOrder", ID2)) // intentional repeat
  assert.notEqual(requestKey("u1", "createPurchaseOrder", ID1), requestKey("u2", "createPurchaseOrder", ID1))
  assert.notEqual(requestKey("u1", "createPurchaseOrder", ID1), requestKey("u1", "createInvoice", ID1))
})

test("only well-formed UUIDs are accepted as request IDs", () => {
  assert.equal(isRequestId(ID1), true)
  assert.equal(isRequestId("not-an-id"), false)
  assert.equal(isRequestId(undefined), false)
  assert.equal(isRequestId(""), false)
})

test("client: a retry or double click reuses the ID; a new intentional submission after success gets a new one", async () => {
  completeRequest("t1")
  const seen: string[] = []
  // double click: two calls before the first finishes -> same ID
  const a = submitOnce("t1", async (id) => { seen.push(id); return { data: 1 } })
  const b = submitOnce("t1", async (id) => { seen.push(id); return { data: 1 } })
  await Promise.all([a, b])
  assert.equal(seen[0], seen[1])
  // after success the ID rotates: next submission differs even with identical content
  await submitOnce("t1", async (id) => { seen.push(id); return { data: 1 } })
  assert.notEqual(seen[2], seen[0])
})

test("client: a failed attempt keeps its ID so the retry is the same submission", async () => {
  completeRequest("t2")
  const ids: string[] = []
  await submitOnce("t2", async (id) => { ids.push(id); return { error: "network" } })
  await submitOnce("t2", async (id) => { ids.push(id); return { data: 1 } })
  assert.equal(ids[0], ids[1])
  assert.notEqual(requestIdFor("t2"), ids[1]) // rotated after the success
  completeRequest("t2")
})

test("client: IDs are tracked per action", () => {
  completeRequest("a"); completeRequest("b")
  assert.notEqual(requestIdFor("a"), requestIdFor("b"))
  completeRequest("a"); completeRequest("b")
})

test("an uncertain or empty response does not rotate the submission ID", async () => {
  const id = requestIdFor("uncertain")
  await submitOnce("uncertain", async () => undefined)
  assert.equal(requestIdFor("uncertain"), id)
  await submitOnce("uncertain", async () => ({ error: "Check the list", alreadySaved: true }))
  assert.equal(requestIdFor("uncertain"), id)
  await assert.rejects(submitOnce("uncertain", async () => { throw new Error("network") }))
  assert.equal(requestIdFor("uncertain"), id)
  completeRequest("uncertain")
})

test("different invoice forms cannot share a pending payment submission", () => {
  const a = requestIdFor("payment", "invoice-a"), b = requestIdFor("payment", "invoice-b")
  assert.notEqual(a, b)
  completeRequest("payment", "invoice-a")
  assert.equal(requestIdFor("payment", "invoice-b"), b)
  completeRequest("payment", "invoice-b")
})
