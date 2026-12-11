import { test } from "node:test"
import assert from "node:assert/strict"

import { validateOrgSettings } from "@/lib/validators/org"

test("valid GSTIN is accepted and normalised", () => {
  const r = validateOrgSettings({ gstin: " 29abcde1234f1z5 ", pincode: "560001" })
  assert.ok("value" in r && r.value.gstin === "29ABCDE1234F1Z5")
})
test("bad GSTIN, PIN, email and phone give plain messages", () => {
  for (const [raw, msg] of [[{ gstin: "123" }, /GSTIN/], [{ pincode: "56" }, /PIN/], [{ email: "x@" }, /email/], [{ phone: "123" }, /Phone/]] as const) {
    const r = validateOrgSettings(raw)
    assert.ok("error" in r && msg.test(r.error))
  }
})
test("empty optional fields are fine", () => assert.ok("value" in validateOrgSettings({})))
