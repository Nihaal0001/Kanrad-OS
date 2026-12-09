import { test } from "node:test"
import assert from "node:assert/strict"

import { pathsToRevalidate, portalHref } from "@/lib/portal/shared"

test("the keep-alive ping stays inside the Cookers portal (so the Cookers access check applies, not Houseware's)", () => {
  assert.equal(portalHref("cooker", "/api/ping"), "/cookers/api/ping")
  assert.equal(portalHref("houseware", "/api/ping"), "/api/ping")
})

test("revalidation covers the page path, plus the /cookers path when Cookers is involved", () => {
  assert.deepEqual(pathsToRevalidate("/market-intel", ["houseware"]), ["/market-intel"])
  assert.deepEqual(pathsToRevalidate("/market-intel", ["cooker"]), ["/market-intel", "/cookers/market-intel"])
  assert.deepEqual(pathsToRevalidate("/market-intel", ["houseware", "cooker"]), ["/market-intel", "/cookers/market-intel"])
  assert.deepEqual(pathsToRevalidate("/", ["houseware", "cooker"]), ["/", "/cookers"])
})
