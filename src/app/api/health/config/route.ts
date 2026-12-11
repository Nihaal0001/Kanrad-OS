import { NextResponse } from "next/server"

import { externalServicesBlockedReason } from "@/lib/external-services"
import { supabaseProjectRef } from "@/lib/supabase/config"

// Non-secret deployment fingerprint, used to prove which Supabase project a deployment talks to.
export const dynamic = "force-dynamic"

export async function GET() {
  return NextResponse.json({
    supabaseProjectRef: supabaseProjectRef(),
    vercelEnv: process.env.VERCEL_ENV ?? "local",
    expectedRefConfigured: Boolean(process.env.EXPECTED_SUPABASE_PROJECT_REF),
    externalServices: externalServicesBlockedReason() ? "blocked" : "enabled",
  })
}
