import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"
import { stockValue } from "@/lib/costing"

// Exercise real modules with deterministic, read-only fixtures; no production data.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function load(path: string, dependencies: Record<string, unknown>): any {
  const source = readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8")
  const js = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText
  const loadedModule = { exports: {} }
  const jsx = (_type: unknown, props: object) => ({ props })
  const evaluate = vm.runInNewContext(`(function(require,module,exports) { ${js}\n })`, { console: { error() {} } })
  evaluate((name: string) => {
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx }
    if (!(name in dependencies)) throw new Error(`Unexpected dependency ${name}`)
    return dependencies[name]
  }, loadedModule, loadedModule.exports)
  return loadedModule.exports
}

test("finance overview uses 3 queries instead of 9, with identical valuation and audit totals", async () => {
  for (const portal of ["houseware", "cooker"]) {
    const queries: string[] = []
    const cacheKeys: string[][] = []
    let fail = false
    const fixtures: Record<string, object[]> = {
      materials: [{ current_stock: 4, cost_per_unit: 15 }, { current_stock: -2, cost_per_unit: 7 }, { current_stock: null, cost_per_unit: null }],
      expenses: [{ receipt_url: "doc" }, { receipt_url: null }, { receipt_url: "" }],
      purchase_invoices: [{ id: "bill" }, { id: "bill2" }],
    }
    const reports = load("actions/finance-reports.ts", {
      "@/lib/costing": { stockValue },
      "@/lib/portal/cache": { unstable_cache: (fn: unknown, keys: string[], options: { tags: string[]; revalidate: number }) => {
        cacheKeys.push(keys)
        assert.equal(options.revalidate, 60)
        assert.ok(options.tags.includes("materials") && options.tags.includes("expenses") && options.tags.includes("purchase_invoices"))
        return fn
      } },
      "@/lib/supabase/admin": { createAdminClient: () => ({ from(table: string) {
        queries.push(`${portal}:${table}`)
        const chain = {
          select: () => chain, eq: () => chain, neq: () => chain, gte: () => chain, lt: () => chain,
          then: (resolve: (result: object) => void) => resolve({ data: fixtures[table] ?? [], error: fail ? { message: "network unavailable" } : null }),
        }
        return chain
      } }) },
    })
    const old = await reports.getFinanceDashboard()
    assert.equal(queries.length, 9)
    queries.length = 0
    const summary = await reports.getFinanceHealthSummary()
    assert.equal(queries.length, 3)
    assert.equal(summary.inventoryValue, old.inventoryValue)
    assert.equal(summary.inventoryValue, 60)
    assert.equal(JSON.stringify(summary.auditReadiness), JSON.stringify(old.auditReadiness))
    assert.equal(summary.auditReadiness.withDocs, 1)
    assert.equal(summary.auditReadiness.total, 5)
    assert.ok(cacheKeys.some(keys => keys.includes("finance-reports-getFinanceHealthSummary")))
    fail = true
    await assert.rejects(reports.getFinanceHealthSummary(), /network unavailable/)
  }
})

test("order options require an active profile before loading and expose only form fields", async () => {
  let identity: object = { user: null, profile: null }
  let reads = 0
  const actions = load("actions/order-form-options.ts", {
    "@/lib/auth-context": { getCurrentProfile: async () => identity },
    "@/actions/customers": { getCustomers: async () => { reads++; return [{ id: "c", name: "Customer", company: null, payment_terms: 45, private_field: "not returned" }] } },
    "@/actions/bom": { getProducts: async () => { reads++; return [{ id: "p", product_name: "Cooker", product_sku: "SKU", materialCost: 123.45, bom_items: ["not returned"] }] } },
  })
  for (const profile of [null, { is_active: false }]) {
    identity = { user: { id: "user" }, profile }
    await assert.rejects(actions.getOrderFormOptions(), /no access/)
    assert.equal(reads, 0)
  }
  identity = { user: { id: "user" }, profile: { is_active: true } }
  const options = await actions.getOrderFormOptions()
  assert.equal(reads, 2)
  assert.equal(JSON.stringify(options), JSON.stringify({
    customers: [{ id: "c", name: "Customer", company: null, payment_terms: 45 }],
    products: [{ id: "p", name: "Cooker", sku: "SKU", materialCost: 123.45 }],
  }))
  const page = readFileSync(new URL("../src/app/(dashboard)/orders/page.tsx", import.meta.url), "utf8")
  assert.doesNotMatch(page, /getCustomers|getProducts|getOrderFormOptions/)
})

test("links prefetch on intent, keep explicit overrides, handlers and navigation protection", () => {
  let intent = false
  let focusCalls = 0
  let navigateCalls = 0
  let prevented = 0
  const { default: Link } = load("components/portal/link.tsx", {
    react: { forwardRef: (fn: unknown) => fn, useState: () => [intent, (value: boolean) => { intent = value }] },
    "next/link": { default: "a" },
    "@/lib/portal/shared": { portalHref: (portal: string, href: string) => portal === "cooker" ? `/cookers${href}` : href },
    "@/components/portal/portal-context": { usePortal: () => "cooker" },
    "@/lib/unsaved-changes": { confirmNavigation: () => false },
  })
  const props = { href: "/orders", onFocus: () => { focusCalls++ }, onNavigate: () => { navigateCalls++ } }
  const render = (extra = {}) => Link({ ...props, ...extra }, null).props
  assert.equal(render().href, "/cookers/orders")
  assert.equal(render().prefetch, false)
  render().onPointerEnter({ pointerType: "touch" })
  assert.equal(render().prefetch, false)
  render().onPointerEnter({ pointerType: "mouse" })
  assert.equal(render().prefetch, null)
  assert.equal(render({ prefetch: false }).prefetch, false)
  assert.equal(render({ prefetch: true }).prefetch, true)
  render().onFocus({})
  assert.equal(focusCalls, 1)
  render().onNavigate({ preventDefault: () => { prevented++ } })
  assert.equal(navigateCalls, 1)
  assert.equal(prevented, 1)
  for (const path of ["sidebar", "mobile-bottom-nav"]) {
    assert.doesNotMatch(readFileSync(new URL(`../src/components/layout/${path}.tsx`, import.meta.url), "utf8"), /prefetch=\{true\}/)
  }
})

test("a profile lookup failure is not treated as missing access or retried by email", async () => {
  let reads = 0
  const auth = load("lib/auth-context.ts", {
    react: { cache: (fn: unknown) => fn },
    "@/lib/supabase/server": { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: "u", email: "u@example.invalid" } } }) },
      from: () => ({ select() { return this }, eq() { return this }, maybeSingle: async () => {
        reads++
        return { data: null, error: { message: "temporary read failure" } }
      } }),
    }) },
  })
  await assert.rejects(auth.getCurrentProfile(), /temporary read failure/)
  assert.equal(reads, 1)
})

test("layout starts independent reads together; optional failures recover, permission errors stay closed", async () => {
  for (const failPermissions of [false, true]) {
    const started: string[] = []
    let release: (() => void) | undefined
    const wait = new Promise<void>(resolve => { release = resolve })
    const layout = load("app/(dashboard)/layout.tsx", {
      "@/lib/auth-context": { getCurrentProfile: async () => ({ user: { id: "u" }, profile: { role: "admin", department: null } }) },
      "@/lib/portal/server": { getPortal: async () => "houseware", runInPortal: (_portal: string, fn: () => unknown) => fn() },
      "@/lib/portal/redirect": { redirectTo: () => { throw new Error("redirect") } },
      "@/actions/notifications": { getUnreadCount: async () => { started.push("unread"); await wait; throw new Error("offline") } },
      "@/actions/users": { getRolePermissions: async () => { started.push("permissions"); await wait; if (failPermissions) throw new Error("permissions unavailable"); return ["orders"] } },
      "@/components/layout/dashboard-shell": { DashboardShell: "shell" },
      "@/lib/supabase/server": { createClient: async () => ({ from: () => ({
        select() { return this }, eq() { return this }, maybeSingle: async () => { started.push("switch"); await wait; return { error: { message: "offline" } } },
      }) }) },
    })
    const rendering = layout.default({ children: "page" })
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(started.sort(), ["permissions", "switch", "unread"])
    release!()
    if (failPermissions) await assert.rejects(rendering, /permissions unavailable/)
    else {
      const result = await rendering
      assert.equal(result.props.unreadCount, 0)
      assert.equal(result.props.canSwitchSection, false)
      assert.equal(JSON.stringify(result.props.allowedPermissions), '["orders"]')
    }
  }
})
