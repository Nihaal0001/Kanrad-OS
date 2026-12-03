import { test } from "node:test"
import assert from "node:assert/strict"

import { bucketFor, isCookerPath, portalFromHeader, portalHref, schemaFor, stripPortalPrefix } from "@/lib/portal/shared"
import { hasValidAccessToken, makeAccessToken } from "@/lib/portal/access-cookie"

test("only the exact /cookers prefix is the cooker portal", () => {
  assert.equal(isCookerPath("/cookers"), true)
  assert.equal(isCookerPath("/cookers/inventory"), true)
  assert.equal(isCookerPath("/cookersx"), false)
  assert.equal(isCookerPath("/inventory/cookers"), false)
  assert.equal(isCookerPath("/"), false)
})

test("the portal prefix is stripped to the page path", () => {
  assert.equal(stripPortalPrefix("/cookers"), "/")
  assert.equal(stripPortalPrefix("/cookers/finance/payables"), "/finance/payables")
  assert.equal(stripPortalPrefix("/finance"), "/finance")
})

test("links stay inside the cooker portal and never double-prefix", () => {
  assert.equal(portalHref("cooker", "/orders"), "/cookers/orders")
  assert.equal(portalHref("cooker", "/"), "/cookers")
  assert.equal(portalHref("cooker", "/cookers/orders"), "/cookers/orders")
  assert.equal(portalHref("cooker", "/orders?x=1#top"), "/cookers/orders?x=1#top")
  assert.equal(portalHref("cooker", "/api/auth/login"), "/cookers/api/auth/login")
})

test("houseware links, absolute URLs and anchors are untouched", () => {
  assert.equal(portalHref("houseware", "/orders"), "/orders")
  assert.equal(portalHref("cooker", "https://example.com/x"), "https://example.com/x")
  assert.equal(portalHref("cooker", "//cdn.example.com/x"), "//cdn.example.com/x")
  assert.equal(portalHref("cooker", "#section"), "#section")
  assert.equal(portalHref("cooker", "mailto:a@b.com"), "mailto:a@b.com")
})

test("anything but the exact header value means Houseware (default is the safe, existing portal)", () => {
  assert.equal(portalFromHeader("cooker"), "cooker")
  assert.equal(portalFromHeader("Cooker"), "houseware")
  assert.equal(portalFromHeader(""), "houseware")
  assert.equal(portalFromHeader(null), "houseware")
  assert.equal(portalFromHeader("houseware"), "houseware")
})

test("each portal has its own schema and storage bucket", () => {
  assert.equal(schemaFor("cooker"), "cooker")
  assert.equal(schemaFor("houseware"), "public")
  assert.equal(bucketFor("cooker", "order-photos"), "cooker-order-photos")
  assert.equal(bucketFor("houseware", "order-photos"), "order-photos")
})

test("access tokens bind to user and portal, and reject tampering", async () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-secret-key"
  const token = await makeAccessToken("user-1", "cooker")
  assert.equal(await hasValidAccessToken(token, "user-1", "cooker"), true)
  assert.equal(await hasValidAccessToken(token, "user-2", "cooker"), false) // other user
  assert.equal(await hasValidAccessToken(token, "user-1", "houseware"), false) // other portal
  assert.equal(await hasValidAccessToken(token.slice(0, -2) + "00", "user-1", "cooker"), false) // forged
  assert.equal(await hasValidAccessToken(undefined, "user-1", "cooker"), false)
  const expired = `${Math.floor(Date.now() / 1000) - 10}.${token.split(".")[1]}`
  assert.equal(await hasValidAccessToken(expired, "user-1", "cooker"), false) // expiry is covered by the signature too
})
