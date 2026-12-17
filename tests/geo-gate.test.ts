import { test } from "node:test"
import assert from "node:assert/strict"

import { checkInsideFactory, isGateActive } from "@/lib/geo-gate"
import { hasValidGeoToken, makeGeoToken, makeAccessToken, hasValidAccessToken, loginSessionId } from "@/lib/portal/access-cookie"

process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-key"
const factory = { lat: 12.8139, long: 77.6953, radius_m: 350 }

test("gate stays off until a real factory location is saved", () => {
  assert.equal(isGateActive(null), false)
  assert.equal(isGateActive({ lat: 0, long: 0, radius_m: 50 }), false)
  assert.equal(isGateActive(factory), true)
})

test("inside the radius passes, outside is refused", () => {
  assert.equal(checkInsideFactory(factory, 12.8139, 77.6953, 10).ok, true)
  assert.equal(checkInsideFactory(factory, 12.8169, 77.6953, 10).ok, true) // ~334 m
  assert.equal(checkInsideFactory(factory, 12.8171, 77.6953, 10).ok, false) // ~356 m
  const far = checkInsideFactory(factory, 12.8239, 77.6953, 10) // ~1.1 km
  assert.equal(far.ok, false)
  assert.equal(!far.ok && far.reason, "outside")
})

test("coarse readings inside pass; missing, invalid or outside readings fail", () => {
  assert.equal(checkInsideFactory(factory, 12.8139, 77.6953, 900).ok, true)
  assert.equal(checkInsideFactory(factory, 12.8239, 77.6953, 900).ok, false)
  assert.equal(checkInsideFactory(factory, NaN, 77.6953, 10).ok, false)
  assert.equal(checkInsideFactory(factory, 120, 77.6953, 10).ok, false)
  assert.equal(checkInsideFactory(factory, 12.8139, 77.6953, -1).ok, false)
})

test("location token is bound to the person and portal and cannot be reused as access", async () => {
  const session = "login-session-1"
  const t = await makeGeoToken("u1", "houseware", session)
  assert.equal(await hasValidGeoToken(t, "u1", "houseware", session), true)
  assert.equal(await hasValidGeoToken(t, "u2", "houseware", session), false)
  assert.equal(await hasValidGeoToken(t, "u1", "cooker", session), false)
  assert.equal(await hasValidGeoToken(t + "x", "u1", "houseware", session), false)
  assert.equal(await hasValidGeoToken(undefined, "u1", "houseware", session), false)
  assert.equal(await hasValidAccessToken(t, "u1", "houseware"), false) // different signature domain
  assert.equal(await hasValidGeoToken(await makeAccessToken("u1", "houseware"), "u1", "houseware", session), false)
})

test("location proof survives time and token refresh, but never a new login or missing session", async t => {
  for (const portal of ["houseware", "cooker"]) {
    const proof = await makeGeoToken("u1", portal, "session-one")
    const now = Date.now()
    const clock = t.mock.method(Date, "now", () => now + 48 * 60 * 60 * 1000)
    assert.equal(await hasValidGeoToken(proof, "u1", portal, "session-one"), true)
    assert.equal(await hasValidGeoToken(proof, "u1", portal, "session-two"), false)
    assert.equal(await hasValidGeoToken(proof, "u1", portal, null), false)
    assert.equal(await hasValidGeoToken("9999999999.old-timed-proof", "u1", portal, "session-one"), false)
    clock.mock.restore()
  }
})

test("session binding uses the verified user's stable session ID, not access-token expiry", () => {
  const session_id = "e7582534-b1d3-4b14-8c21-f03b759ade45"
  const jwt = (claims: object) => `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`
  for (const exp of [100, 200]) assert.equal(loginSessionId(jwt({ sub: "u1", session_id, exp }), "u1"), session_id)
  for (const token of [undefined, "bad", jwt({ sub: "other", session_id }), jwt({ sub: "u1" }), jwt({ sub: "u1", session_id: "" })]) {
    assert.equal(loginSessionId(token, "u1"), null)
  }
})
