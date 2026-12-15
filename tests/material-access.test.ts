import { test } from "node:test"
import assert from "node:assert/strict"
import { canCreateMaterial } from "../src/lib/material-access"

const nihaal = "f8372446-aeb6-4f03-bc52-46c871bced5f"
const karthik = "495f2f28-9a16-43bf-bc46-15cac6dcdb22"
test("both allowlisted active admins can add materials", () => {
  for (const id of [nihaal, karthik]) {
    assert.equal(canCreateMaterial(id, { role: "admin", is_active: true }), true)
  }
})
test("other admins, inactive accounts, non-admins and missing memberships cannot add materials", () => {
  assert.equal(canCreateMaterial("another-account", { role: "admin", is_active: true }), false)
  assert.equal(canCreateMaterial(nihaal, { role: "admin", is_active: false }), false)
  assert.equal(canCreateMaterial(nihaal, { role: "qc_head", is_active: true }), false)
  assert.equal(canCreateMaterial(nihaal, null), false)
  assert.equal(canCreateMaterial(nihaal, { role: "admin" }), false)
  assert.equal(canCreateMaterial(undefined, { role: "admin", is_active: true }), false)
})
