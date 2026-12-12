import { test } from "node:test"
import assert from "node:assert/strict"

import { loginPortals, portalHome } from "@/lib/login-routing"

test("common login routes single-section staff to their allowed section", () => {
  assert.deepEqual(loginPortals(true, false, "houseware"), ["houseware"])
  assert.deepEqual(loginPortals(false, true, "houseware"), ["cooker"])
  assert.equal(portalHome("houseware"), "/")
  assert.equal(portalHome("cooker"), "/cookers")
})

test("common login offers both only to dual-section staff", () => {
  assert.deepEqual(loginPortals(true, true, "houseware"), ["houseware", "cooker"])
  assert.deepEqual(loginPortals(false, false, "houseware"), [])
})

test("legacy Cooker login never grants Houseware as a fallback", () => {
  assert.deepEqual(loginPortals(true, true, "cooker"), ["cooker"])
  assert.deepEqual(loginPortals(true, false, "cooker"), [])
})
