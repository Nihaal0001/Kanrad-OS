import { test } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

import { supabaseAnonKey, supabaseProjectRef, supabaseUrl } from "@/lib/supabase/config"

const PROD_REF = "bdskmkfubdmmzvntzzgu"
const ROOT = join(import.meta.dirname, "..")

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(p)
  }
  return out
}

const runtimeFiles = [...walk(join(ROOT, "src")), join(ROOT, "next.config.ts")]

test("no runtime source hardcodes the production project ref", () => {
  const hits = runtimeFiles.filter((f) => readFileSync(f, "utf8").includes(PROD_REF))
  assert.deepEqual(hits, [])
})

test("no runtime source embeds a Supabase JWT or a literal supabase.co URL", () => {
  const hits = runtimeFiles.filter((f) => {
    const s = readFileSync(f, "utf8")
    return /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./.test(s) || /https?:\/\/[a-z0-9]+\.supabase\.co/.test(s)
  })
  assert.deepEqual(hits, [])
})

test("every Supabase client constructor takes its URL/key from configuration", () => {
  const ctor = /\b(createBrowserClient|createServerClient|createClient)\(\s*([^,)]+),\s*([^,)]+)/g
  const bad: string[] = []
  for (const f of runtimeFiles) {
    const s = readFileSync(f, "utf8")
    if (!/@supabase\/(ssr|supabase-js)/.test(s)) continue
    for (const m of s.matchAll(ctor)) {
      const [, , url, key] = m
      const okUrl = /NEXT_PUBLIC_SUPABASE_URL|supabaseUrl\(\)|\burl\b/.test(url)
      const okKey = /NEXT_PUBLIC_SUPABASE_ANON_KEY|SUPABASE_SERVICE_ROLE_KEY|supabaseAnonKey\(\)|\bkey\b/.test(key)
      if (!okUrl || !okKey) bad.push(`${f}: ${m[0]}`)
    }
  }
  assert.deepEqual(bad, [])
})

test("config follows the environment and derives the project ref from the URL", () => {
  const prev = { u: process.env.NEXT_PUBLIC_SUPABASE_URL, k: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY }
  try {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://stagingref123.supabase.co"
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test"
    assert.equal(supabaseUrl(), "https://stagingref123.supabase.co")
    assert.equal(supabaseAnonKey(), "anon-test")
    assert.equal(supabaseProjectRef(), "stagingref123")
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    assert.throws(() => supabaseUrl())
  } finally {
    if (prev.u === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = prev.u
    if (prev.k === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY; else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prev.k
  }
})
