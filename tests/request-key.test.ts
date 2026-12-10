import { test } from "node:test"
import assert from "node:assert/strict"

import { requestKey } from "@/lib/request-key"

test("identical requests share a key; any change in person, action or data gives a new one", () => {
  const a = requestKey("u1", "createPurchaseOrder", { x: 1, items: [{ q: 2 }] })
  assert.equal(a, requestKey("u1", "createPurchaseOrder", { x: 1, items: [{ q: 2 }] }))
  assert.notEqual(a, requestKey("u2", "createPurchaseOrder", { x: 1, items: [{ q: 2 }] }))
  assert.notEqual(a, requestKey("u1", "createInvoice", { x: 1, items: [{ q: 2 }] }))
  assert.notEqual(a, requestKey("u1", "createPurchaseOrder", { x: 1, items: [{ q: 3 }] }))
  assert.match(a, /^u1:createPurchaseOrder:[0-9a-f]{32}$/)
})
