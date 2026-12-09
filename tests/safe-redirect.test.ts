import { test } from "node:test"
import assert from "node:assert/strict"

import { isSafeInternalPath, safeInternalPath } from "@/lib/safe-redirect"

test("ordinary in-app paths are allowed unchanged", () => {
  for (const ok of ["/", "/orders", "/orders/123?tab=items#top", "/cookers", "/cookers/finance/invoices?x=1", "/a%20b", "/search?q=a%2Fb", "/x?next=https://example.com"]) {
    assert.equal(isSafeInternalPath(ok), true, ok)
    assert.equal(safeInternalPath(ok), ok)
  }
})

test("protocol-relative, absolute and scheme URLs are rejected", () => {
  for (const bad of ["//evil.com", "///evil.com", "https://evil.com", "http://evil.com/x", "javascript:alert(1)", "evil.com", "orders", "", " /orders", "data:text/html,x"]) {
    assert.equal(isSafeInternalPath(bad), false, JSON.stringify(bad))
    assert.equal(safeInternalPath(bad, "/fallback"), "/fallback")
  }
})

test("backslash variants are rejected (browsers treat \\ like /)", () => {
  for (const bad of ["/\\evil.com", "/\\\\evil.com", "\\\\evil.com", "\\/evil.com", "/orders\\..\\x"]) {
    assert.equal(isSafeInternalPath(bad), false, JSON.stringify(bad))
  }
})

test("encoded and double-encoded bypasses are rejected", () => {
  for (const bad of ["/%5Cevil.com", "/%5cevil.com", "/%2F%2Fevil.com", "%2F%2Fevil.com", "/%252F%252Fevil.com", "/%255Cevil.com", "/%25255Cevil.com", "/%09/evil.com", "/%0d%0a/evil.com", "/%2e%2e%5c%5cevil.com", "/%E0%A4%A"]) {
    assert.equal(isSafeInternalPath(bad), false, bad)
  }
})

test("control characters and non-strings are rejected", () => {
  for (const bad of ["/\t/evil.com", "/\n/evil.com", "/\r\nLocation: x", "/\u0000", null, undefined, 42, {}, ["/ok"]]) {
    assert.equal(isSafeInternalPath(bad as unknown), false, JSON.stringify(bad))
  }
  assert.equal(safeInternalPath(null), "/")
  assert.equal(safeInternalPath("/x".repeat(2000)), "/")
})
