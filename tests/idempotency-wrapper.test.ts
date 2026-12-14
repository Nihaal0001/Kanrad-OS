import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"
import { isRequestId, requestKey } from "@/lib/request-key"
import { decideClaim } from "@/lib/idempotency-state"
import { isUncertainSaveError } from "@/lib/save-feedback"

// Execute the real server wrapper with an in-memory Supabase boundary. No network or DB writes.
type Row = { status: string; updated_at: string; result?: unknown; error?: unknown }
function fixture(failClaim = false) {
  let row: Row | null = null
  const chain = () => {
    const query = {
      eq: () => query,
      select: () => query,
      maybeSingle: async () => ({ data: row }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [{ key: "claim" }], error: null }).then(resolve),
    }
    return query
  }
  const db = { from: () => ({
    insert: async () => {
      if (failClaim) return { error: { code: "503", message: "unavailable" } }
      if (row) return { error: { code: "23505" } }
      row = { status: "in_progress", updated_at: new Date().toISOString() }
      return { error: null }
    },
    select: () => chain(),
    update: (patch: Partial<Row>) => { if (row) Object.assign(row, patch); return chain() },
  }) }
  const dependencies: Record<string, unknown> = {
    "@/lib/supabase/server": { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "user" } } }) } }) },
    "@/lib/supabase/admin": { createAdminClient: () => db },
    "@/lib/request-key": { isRequestId, requestKey },
    "@/lib/idempotency-state": { decideClaim },
    "@/lib/save-feedback": { isUncertainSaveError },
  }
  const source = readFileSync(new URL("../src/lib/idempotency.ts", import.meta.url), "utf8")
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const loadedModule = { exports: {} as Record<string, unknown> }
  const evaluate = vm.runInNewContext(`(function(require,module,exports) { ${js}\n })`, { Date, console: { error: () => {} } })
  evaluate((name: string) => {
    if (!(name in dependencies)) throw new Error(`Unexpected dependency ${name}`)
    return dependencies[name]
  }, loadedModule, loadedModule.exports)
  const run = loadedModule.exports.withRequestId as (action: string, args: { request_id: string }, save: () => Promise<object>) => Promise<Record<string, unknown>>
  const call = (save: () => Promise<object>) => run("testCreate", { request_id: "11111111-1111-4111-8111-111111111111" }, save)
  return { call, row: () => row, makeStale: () => { if (row) row.updated_at = "2000-01-01T00:00:00Z" } }
}

test("claim-store failure fails closed before calling the business mutation", async () => {
  const f = fixture(true)
  const result = await f.call(async () => assert.fail("write must not run"))
  assert.match(String(result.error), /Nothing was submitted/)
})

test("a confirmed result is returned again without a second mutation", async () => {
  const f = fixture()
  let writes = 0
  await f.call(async () => { writes++; return { data: { id: "record" } } })
  const result = await f.call(async () => { writes++; return {} })
  assert.equal(writes, 1)
  assert.equal(result.alreadySaved, true)
  assert.equal(f.row()?.status, "completed")
})

test("an exception after a possible commit stays uncertain, even after the stale window", async () => {
  const f = fixture()
  let writes = 0
  await assert.rejects(f.call(async () => { writes++; throw new Error("connection dropped after commit") }))
  assert.equal(f.row()?.status, "in_progress")
  f.makeStale()
  const result = await f.call(async () => { writes++; return {} })
  assert.equal(result.reviewRequired, true)
  assert.equal(writes, 1)
})

test("returned transport errors also stay uncertain and are not automatically replayed", async () => {
  const f = fixture()
  const first = await f.call(async () => ({ error: "TypeError: fetch failed" }))
  assert.equal(first.reviewRequired, true)
  assert.equal(f.row()?.status, "in_progress")
  f.makeStale()
  const retry = await f.call(async () => assert.fail("write must not replay"))
  assert.equal(retry.reviewRequired, true)
})

test("an explicit validation failure may be corrected and retried", async () => {
  const f = fixture()
  await f.call(async () => ({ error: "Amount must be positive" }))
  assert.equal(f.row()?.status, "failed")
  const retry = await f.call(async () => ({ data: { id: "record" } }))
  assert.ok(retry.data)
  assert.equal(f.row()?.status, "completed")
})
