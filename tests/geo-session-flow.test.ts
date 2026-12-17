import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"
import * as proofs from "@/lib/portal/access-cookie"
import * as portal from "@/lib/portal/shared"
import * as gate from "@/lib/geo-gate"

process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-key"
const sessionId = "e7582534-b1d3-4b14-8c21-f03b759ade45"
const jwt = (sid: string) => `header.${Buffer.from(JSON.stringify({ sub: "u", session_id: sid })).toString("base64url")}.signature`

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function load(path: string, dependencies: Record<string, unknown>): any {
  const js = ts.transpileModule(readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(`(function(require,module,exports) { ${js}\n })`, { Headers, URL })((name: string) => {
    if (!(name in dependencies)) throw new Error(`Unexpected dependency ${name}`)
    return dependencies[name]
  }, loadedModule, loadedModule.exports)
  return loadedModule.exports
}

function response(kind: string, body?: unknown, options?: { status?: number }) {
  return { kind, body, status: options?.status ?? 200, cookies: {
    values: new Map<string, string>(),
    set(name: string, value: string) { this.values.set(name, value) },
  } }
}
const NextResponse = {
  next: () => response("next"), rewrite: () => response("rewrite"),
  redirect: (url: URL) => response("redirect", url.pathname, { status: 307 }),
  json: (body: unknown, options?: { status?: number }) => response("json", body, options),
}
function request(path: string, values = new Map<string, string>(), method = "GET", body: object = {}) {
  const url = new URL(`https://erp.example.invalid${path}`)
  return { method, url: url.href, nextUrl: Object.assign(url, { clone: () => new URL(url) }), headers: new Headers(),
    cookies: { get: (name: string) => values.has(name) ? { value: values.get(name) } : undefined,
      getAll: () => [...values].map(([name, value]) => ({ name, value })), set: (name: string, value: string) => values.set(name, value) },
    json: async () => body,
  }
}

test("proxy allows repeated pages and writes after verification, but a new login needs a fresh check", async () => {
  for (const section of ["houseware", "cooker"]) {
    let currentSession = sessionId
    let role = "worker"
    const supabase = {
      auth: { getUser: async () => ({ data: { user: { id: "u" } } }), getSession: async () => ({ data: { session: { access_token: jwt(currentSession) } } }) },
      schema: () => ({ from: () => ({ select() { return this }, eq() { return this }, maybeSingle: async () => ({ data: { is_active: true, role } }) }) }),
    }
    const proxy = load("proxy.ts", {
      "@supabase/ssr": { createServerClient: () => supabase }, "next/server": { NextResponse },
      "@/lib/portal/shared": portal, "@/lib/portal/access-cookie": proofs,
      "@/lib/supabase/config": { supabaseUrl: () => "https://example.invalid", supabaseAnonKey: () => "test" },
    }).proxy
    const base = section === "cooker" ? "/cookers" : ""
    const cookies = new Map([
      [proofs.accessCookieName(section), await proofs.makeAccessToken("u", section)],
      [proofs.geoCookieName(section), await proofs.makeGeoToken("u", section, sessionId)],
    ])
    for (const path of ["/orders", "/finance", "/inventory"]) {
      const result = await proxy(request(`${base}${path}`, cookies))
      assert.equal(result.kind, section === "cooker" ? "rewrite" : "next")
    }
    assert.equal((await proxy(request(`${base}/orders`, cookies, "POST"))).status, 200)
    currentSession = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    assert.equal((await proxy(request(`${base}/orders`, cookies))).body, `${base}/location-check`)
    assert.equal((await proxy(request(`${base}/orders`, cookies, "POST"))).status, 403)
    // An admin needs no GPS even with no prior proofs.
    role = "admin"
    const admin = await proxy(request(`${base}/orders`))
    assert.equal(admin.status, 200)
    assert.equal(await proofs.hasValidGeoToken(admin.cookies.values.get(proofs.geoCookieName(section)), "u", section, currentSession), true)
  }
})

test("verification endpoint reuses session proof without reading GPS/settings; new sessions must verify", async () => {
  for (const section of ["houseware", "cooker"]) {
    let reads = 0
    let role = "worker"
    const chain = (data: () => object) => ({ select() { return this }, eq() { return this }, maybeSingle: async () => { reads++; return { data: data() } } })
    const verify = load("app/api/geo/verify/route.ts", {
      "next/server": { NextResponse },
      "@/lib/supabase/server": { createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: "u" } } }), getSession: async () => ({ data: { session: { access_token: jwt(sessionId) } } }) },
        from: () => chain(() => ({ role, full_name: "Staff" })),
      }) },
      "@/lib/supabase/admin": { createAdminClient: () => ({ from: () => chain(() => ({ value: { lat: 12.8139, long: 77.6953, radius_m: 350 } })) }) },
      "@/lib/portal/server": { getPortal: async () => section }, "@/lib/portal/access-cookie": proofs,
      "@/lib/geo-gate": gate, "@/actions/audit": { logAudit: async () => {} },
    }).POST
    const cookies = new Map([[proofs.geoCookieName(section), await proofs.makeGeoToken("u", section, sessionId)]])
    assert.equal((await verify(request("/api/geo/verify", cookies, "POST", { probe: true }))).body.ok, true)
    assert.equal(reads, 0)
    cookies.clear()
    const probe = await verify(request("/api/geo/verify", cookies, "POST", { probe: true }))
    assert.equal(probe.body.needLocation, true)
    assert.equal((await verify(request("/api/geo/verify", cookies, "POST", { lat: 10, long: 70 }))).status, 403)
    const inside = await verify(request("/api/geo/verify", cookies, "POST", { lat: 12.8139, long: 77.6953, accuracy: 10 }))
    assert.equal(await proofs.hasValidGeoToken(inside.cookies.values.get(proofs.geoCookieName(section)), "u", section, sessionId), true)
    role = "admin"
    assert.equal((await verify(request("/api/geo/verify", cookies, "POST"))).body.ok, true)
  }
})

test("logout endpoint clears both sections' proofs without touching unrelated preferences", async () => {
  const removed: string[] = []
  const logout = load("app/api/auth/logout/route.ts", {
    "next/server": { NextResponse },
    "next/headers": { cookies: async () => ({
      getAll: () => ["sb-session", "kp_geo_houseware", "kp_geo_cooker", "kp_access_houseware", "kp_access_cooker", "theme"].map(name => ({ name })),
      delete: (name: string) => removed.push(name),
    }) },
  }).POST
  assert.equal((await logout()).status, 200)
  assert.deepEqual(removed, ["sb-session", "kp_geo_houseware", "kp_geo_cooker", "kp_access_houseware", "kp_access_cooker"])
})
