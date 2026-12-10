import { test } from "node:test"
import assert from "node:assert/strict"

import { createPortalTtlCache } from "@/lib/portal/ttl-cache"

test("a cached value is only ever served to the portal that stored it", () => {
  const c = createPortalTtlCache<string[]>(1000)
  c.set("houseware", ["houseware insight"], 0)
  assert.deepEqual(c.get("houseware", 500), ["houseware insight"])
  assert.equal(c.get("cooker", 500), undefined) // the leak this cache used to have
  c.set("cooker", ["cooker insight"], 0)
  assert.deepEqual(c.get("cooker", 500), ["cooker insight"])
  assert.deepEqual(c.get("houseware", 500), ["houseware insight"])
})

test("entries expire, and clearing one portal leaves the other alone", () => {
  const c = createPortalTtlCache<number>(1000)
  c.set("houseware", 1, 0); c.set("cooker", 2, 0)
  assert.equal(c.get("houseware", 1001), undefined)
  c.clear("houseware")
  assert.equal(c.get("cooker", 500), 2)
})
