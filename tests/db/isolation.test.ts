// Live check against the Kanrad Supabase project: Houseware (public) and Cookers (cooker) must never mix.
// Opt-in:  npm run test:db   (reads .env.local). Test rows are created and deleted by the test itself.
import { after, test } from "node:test"
import assert from "node:assert/strict"

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const skip = !URL_ || !KEY ? "needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (npm run test:db)" : false

type Schema = "public" | "cooker"
const headers = (schema: Schema, extra: Record<string, string> = {}) => ({
  apikey: KEY!, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json",
  "Accept-Profile": schema, "Content-Profile": schema, ...extra,
})
const get = async (schema: Schema, path: string) => (await fetch(`${URL_}/rest/v1/${path}`, { headers: headers(schema) })).json() as Promise<any>
const post = async (schema: Schema, table: string, body: object) =>
  (await fetch(`${URL_}/rest/v1/${table}`, { method: "POST", headers: headers(schema, { Prefer: "return=representation" }), body: JSON.stringify(body) })).json() as Promise<any>
const del = (schema: Schema, path: string) => fetch(`${URL_}/rest/v1/${path}`, { method: "DELETE", headers: headers(schema) })

const SKU = `ZZ-ISOLATION-${Date.now()}`
const created: Array<[Schema, string]> = []

after(async () => {
  for (const [schema, path] of created.reverse()) await del(schema, path)
})

test("both portals have the same tables, and no restaurant objects exist", { skip }, async () => {
  const tables = async (schema: Schema) => {
    const spec = await (await fetch(`${URL_}/rest/v1/`, { headers: headers(schema) })).json() as any
    return Object.keys(spec.paths).filter((p) => p !== "/" && !p.startsWith("/rpc/")).map((p) => p.slice(1)).sort()
  }
  const [pub, coo] = [await tables("public"), await tables("cooker")]
  assert.deepEqual(coo, pub, "cooker must mirror public table-for-table")
  assert.ok(pub.length >= 69)
  assert.equal([...pub, ...coo].some((t) => t.startsWith("restaurant")), false, "no restaurant tables anywhere")
})

test("a cooker write is invisible to Houseware, and stock triggers stay in their own schema", { skip }, async () => {
  const [mat] = await post("cooker", "materials", { sku: SKU, name: "isolation test", unit: "pcs" })
  assert.ok(mat?.id, `could not create cooker material: ${JSON.stringify(mat)}`)
  created.push(["cooker", `materials?id=eq.${mat.id}`])

  assert.equal((await get("public", `materials?sku=eq.${SKU}&select=id`)).length, 0, "cooker material leaked into public")
  assert.equal((await get("cooker", `materials?sku=eq.${SKU}&select=id`)).length, 1)

  const before = (await get("public", "stock_transactions?select=id")).length
  await post("cooker", "stock_transactions", { material_id: mat.id, type: "purchase_in", quantity: 7, reference_type: "manual" })
  const [after_] = await get("cooker", `materials?id=eq.${mat.id}&select=current_stock`)
  assert.equal(Number(after_.current_stock), 7, "cooker stock trigger must update cooker.materials")
  assert.equal((await get("public", "stock_transactions?select=id")).length, before, "cooker stock entry leaked into public")
})

test("document numbers: Houseware is KH-, Cookers is KHCO- (separate series)", { skip }, async () => {
  const [coo] = await post("cooker", "purchase_orders", { supplier_name: "zz isolation" })
  assert.ok(coo?.id, JSON.stringify(coo))
  created.push(["cooker", `purchase_orders?id=eq.${coo.id}`])
  assert.match(coo.po_number, /^KHCO-PO-\d{6}-\d{3}$/)

  const [pub] = await post("public", "purchase_orders", { supplier_name: "zz isolation" })
  assert.ok(pub?.id, JSON.stringify(pub))
  created.push(["public", `purchase_orders?id=eq.${pub.id}`])
  assert.match(pub.po_number, /^KH-PO-\d{6}-\d{3}$/)
})

test("cooker has the setup data it needs to run (permissions, accounts, stages)", { skip }, async () => {
  for (const t of ["role_permissions", "chart_of_accounts", "production_stages", "expense_categories"]) {
    const rows = await get("cooker", `${t}?select=*&limit=1`)
    assert.ok(Array.isArray(rows) && rows.length === 1, `cooker.${t} has no setup data`)
  }
})
