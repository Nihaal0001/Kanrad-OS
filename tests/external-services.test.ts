import { test } from "node:test"
import assert from "node:assert/strict"

import { externalKey, externalServicesEnabled } from "@/lib/external-services"
import { supabaseUrl } from "@/lib/supabase/config"

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const prev: Record<string, string | undefined> = {}
  for (const k of Object.keys(vars)) { prev[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k] }
  try { fn() } finally { for (const k of Object.keys(prev)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k] } }
}

test("Preview deployments never receive third-party keys", () => {
  withEnv({ VERCEL_ENV: "preview", EXTERNAL_SERVICES: undefined, RESEND_API_KEY: "k" }, () => {
    assert.equal(externalServicesEnabled(), false)
    assert.equal(externalKey("RESEND_API_KEY"), undefined)
  })
})

test("Production keeps third-party services unless explicitly switched off", () => {
  withEnv({ VERCEL_ENV: "production", EXTERNAL_SERVICES: undefined, GEMINI_API_KEY: "k" }, () => {
    assert.equal(externalKey("GEMINI_API_KEY"), "k")
  })
  withEnv({ VERCEL_ENV: "production", EXTERNAL_SERVICES: "off", GEMINI_API_KEY: "k" }, () => {
    assert.equal(externalKey("GEMINI_API_KEY"), undefined)
  })
})

test("Preview can opt in explicitly", () => {
  withEnv({ VERCEL_ENV: "preview", EXTERNAL_SERVICES: "on", SARVAM_API_KEY: "k" }, () => {
    assert.equal(externalKey("SARVAM_API_KEY"), "k")
  })
})

test("a deployment fails closed when its Supabase project is not the expected one", () => {
  withEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://prodref.supabase.co", EXPECTED_SUPABASE_PROJECT_REF: "stagingref" }, () => {
    assert.throws(() => supabaseUrl(), /EXPECTED_SUPABASE_PROJECT_REF/)
  })
  withEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://stagingref.supabase.co", EXPECTED_SUPABASE_PROJECT_REF: "stagingref" }, () => {
    assert.equal(supabaseUrl(), "https://stagingref.supabase.co")
  })
})
