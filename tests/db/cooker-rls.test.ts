// Live RLS regression test for the Cooker portal, run through the real Supabase REST API with real
// signed-in JWTs (not by reading policy text). Run AFTER migration 00092 is applied:  npm run test:db
// Creates four throw-away logins (Houseware-only, inactive cooker, active member, cooker admin) and
// deletes everything it made, even when an assertion fails.
import { after, before, test } from "node:test"
import assert from "node:assert/strict"

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
const skip = !URL_ || !ANON || !SERVICE ? "needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (npm run test:db)" : false

type Who = "anon" | "house" | "off" | "member" | "admin" | "service"
const RUN = `zz-rls-${Date.now()}`
const SKU = `ZZ-RLS-${Date.now()}`
const PASSWORD = `Zz-${Math.random().toString(36).slice(2)}-${Date.now()}!`
const users: Record<string, { id: string; email: string; token: string }> = {}
const cleanupAuthIds: string[] = []

async function api(who: Who, method: string, path: string, body?: object, schema: "cooker" | "public" = "cooker") {
  const bearer = who === "service" ? SERVICE! : who === "anon" ? ANON! : users[who].token
  const res = await fetch(`${URL_}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: who === "service" ? SERVICE! : ANON!, Authorization: `Bearer ${bearer}`, "Content-Type": "application/json",
      "Accept-Profile": schema, "Content-Profile": schema, Prefer: "return=representation",
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  return { status: res.status, ok: res.ok, json }
}

/** A read counts as blocked if it errors or returns no rows. */
const readBlocked = (r: { ok: boolean; json: any }) => !r.ok || (Array.isArray(r.json) && r.json.length === 0)
/** A write counts as blocked if it errors or touched no rows. */
const writeBlocked = (r: { ok: boolean; json: any }) => !r.ok || (Array.isArray(r.json) && r.json.length === 0)

async function createLogin(key: string) {
  const email = `${RUN}-${key}@example.invalid`
  const created = await (await fetch(`${URL_}/auth/v1/admin/users`, {
    method: "POST", headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD, email_confirm: true }),
  })).json() as any
  assert.ok(created.id, `could not create ${key}: ${JSON.stringify(created)}`)
  cleanupAuthIds.push(created.id)
  const session = await (await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: ANON!, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }),
  })).json() as any
  assert.ok(session.access_token, `could not sign in ${key}: ${JSON.stringify(session)}`)
  users[key] = { id: created.id, email, token: session.access_token }
}

before(async () => {
  if (skip) return
  for (const k of ["house", "off", "member", "admin"]) await createLogin(k)
  for (const [key, role, active] of [["off", "worker", false], ["member", "worker", true], ["admin", "admin", true]] as const) {
    const r = await api("service", "POST", "profiles", { full_name: `${RUN} ${key}`, role, is_active: active, auth_id: users[key].id, email: users[key].email })
    assert.ok(r.ok, `could not create cooker profile ${key}: ${JSON.stringify(r.json)}`)
  }
  const m = await api("service", "POST", "materials", { sku: SKU, name: "rls seed", unit: "pcs" })
  assert.ok(m.ok, JSON.stringify(m.json))
})

after(async () => {
  if (skip) return
  await api("service", "DELETE", `materials?sku=like.${encodeURIComponent("ZZ-RLS-*")}`)
  for (const id of cleanupAuthIds) {
    await api("service", "DELETE", `profiles?auth_id=eq.${id}`)
    await api("service", "DELETE", `profiles?auth_id=eq.${id}`, undefined, "public")
    await fetch(`${URL_}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}` } })
  }
})

test("unauthenticated (anon key) cannot read or write any cooker table", { skip }, async () => {
  for (const t of ["materials", "profiles", "invoices", "role_permissions", "app_settings"]) {
    const r = await api("anon", "GET", `${t}?select=*&limit=1`)
    assert.ok(readBlocked(r), `anon read cooker.${t}: ${r.status} ${JSON.stringify(r.json)?.slice(0, 120)}`)
  }
  const w = await api("anon", "POST", "materials", { sku: `${SKU}-ANON`, name: "x", unit: "pcs" })
  assert.equal(w.ok, false, "anon wrote cooker.materials")
  const rpc = await fetch(`${URL_}/rest/v1/rpc/is_member`, { method: "POST", headers: { apikey: ANON!, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json", "Content-Profile": "cooker" }, body: "{}" })
  assert.equal(rpc.ok, false, "anon can call cooker.is_member()")
})

test("a signed-in Houseware-only user cannot read or write cooker data", { skip }, async () => {
  for (const t of ["materials", "profiles", "role_permissions", "invoices", "app_settings"]) {
    assert.ok(readBlocked(await api("house", "GET", `${t}?select=*`)), `house user read cooker.${t}`)
  }
  assert.equal((await api("house", "POST", "materials", { sku: `${SKU}-H`, name: "x", unit: "pcs" })).ok, false, "house user inserted a cooker material")
  assert.ok(writeBlocked(await api("house", "PATCH", `materials?sku=eq.${SKU}`, { name: "hacked" })), "house user updated a cooker material")
  assert.ok(writeBlocked(await api("house", "DELETE", `materials?sku=eq.${SKU}`)), "house user deleted a cooker material")
  const [seed] = (await api("service", "GET", `materials?sku=eq.${SKU}&select=name`)).json
  assert.equal(seed?.name, "rls seed", "the seed material was altered")
})

test("a Houseware-only user cannot create or update cooker.profiles", { skip }, async () => {
  const ins = await api("house", "POST", "profiles", { full_name: `${RUN} self`, role: "admin", is_active: true, auth_id: users.house.id })
  assert.equal(ins.ok, false, "house user created a cooker admin profile")
  assert.ok(writeBlocked(await api("house", "PATCH", `profiles?auth_id=eq.${users.member.id}`, { role: "admin" })), "house user changed a cooker role")
  const check = await api("service", "GET", `profiles?auth_id=eq.${users.house.id}&select=id`)
  assert.equal(check.json.length, 0, "a cooker profile exists for the Houseware-only user")
})

test("an inactive cooker user has no access", { skip }, async () => {
  assert.ok(readBlocked(await api("off", "GET", "materials?select=*")))
  assert.ok(readBlocked(await api("off", "GET", "profiles?select=*")))
  assert.equal((await api("off", "POST", "materials", { sku: `${SKU}-OFF`, name: "x", unit: "pcs" })).ok, false)
})

test("an active member can do their permitted work", { skip }, async () => {
  assert.ok((await api("member", "GET", `materials?sku=eq.${SKU}&select=sku`)).json.length === 1, "member cannot read cooker data")
  const ins = await api("member", "POST", "materials", { sku: `${SKU}-M`, name: "member write", unit: "pcs" })
  assert.ok(ins.ok, `member cannot insert: ${JSON.stringify(ins.json)}`)
  const upd = await api("member", "PATCH", `materials?sku=eq.${SKU}-M`, { name: "member edit" })
  assert.ok(upd.ok && upd.json.length === 1, "member cannot update")
  assert.ok((await api("member", "GET", "profiles?select=full_name")).json.length >= 3, "member cannot list profiles")
  const own = await api("member", "PATCH", `profiles?auth_id=eq.${users.member.id}`, { full_name: `${RUN} renamed` })
  assert.ok(own.ok && own.json.length === 1, "member cannot edit their own name")
})

test("an active non-admin member cannot grant themselves or anyone admin access", { skip }, async () => {
  const self = await api("member", "PATCH", `profiles?auth_id=eq.${users.member.id}`, { role: "admin" })
  assert.ok(writeBlocked(self), "member promoted self")
  assert.ok(writeBlocked(await api("member", "PATCH", `profiles?auth_id=eq.${users.member.id}`, { monthly_salary: 999999 })), "member changed own salary")
  assert.ok(writeBlocked(await api("member", "PATCH", `profiles?auth_id=eq.${users.off.id}`, { role: "admin", is_active: true })), "member promoted someone else")
  assert.equal((await api("member", "POST", "profiles", { full_name: `${RUN} fake`, role: "admin", is_active: true, auth_id: users.house.id })).ok, false, "member created an admin profile")
  assert.ok(writeBlocked(await api("member", "DELETE", `profiles?auth_id=eq.${users.admin.id}`)), "member deleted an admin profile")
  assert.ok(writeBlocked(await api("member", "PATCH", "role_permissions?permission=not.is.null", { permission: "x" })), "member edited role_permissions")
  const after_ = (await api("service", "GET", `profiles?auth_id=in.(${users.member.id},${users.off.id},${users.admin.id})&select=auth_id,role,is_active`)).json as any[]
  assert.equal(after_.find((p) => p.auth_id === users.member.id).role, "worker")
  assert.equal(after_.find((p) => p.auth_id === users.off.id).is_active, false)
  assert.equal(after_.find((p) => p.auth_id === users.admin.id).role, "admin")
})

test("a cooker admin keeps the intended admin operations", { skip }, async () => {
  const promote = await api("admin", "PATCH", `profiles?auth_id=eq.${users.off.id}`, { role: "floor_supervisor" })
  assert.ok(promote.ok && promote.json.length === 1, "admin cannot change a role")
  const toggle = await api("admin", "PATCH", `profiles?auth_id=eq.${users.off.id}`, { is_active: false })
  assert.ok(toggle.ok && toggle.json.length === 1, "admin cannot change status")
  assert.ok((await api("admin", "GET", "audit_logs?select=id&limit=1")).ok, "admin cannot read audit logs")
  assert.ok((await api("admin", "GET", "role_permissions?select=role&limit=1")).json.length === 1, "admin cannot read role_permissions")
})

test("service-role (server) operations still work", { skip }, async () => {
  assert.ok((await api("service", "GET", "profiles?select=id&limit=1")).json.length === 1)
  const r = await api("service", "PATCH", `materials?sku=eq.${SKU}`, { name: "rls seed" })
  assert.ok(r.ok && r.json.length === 1)
})

test("cooker writes stay isolated from Houseware", { skip }, async () => {
  const pub = await api("service", "GET", `materials?sku=like.${encodeURIComponent("ZZ-RLS-*")}&select=id`, undefined, "public")
  assert.equal(pub.json.length, 0, "a cooker test material appeared in public.materials")
})
