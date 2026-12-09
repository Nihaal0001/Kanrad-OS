import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { safeInternalPath } from "@/lib/safe-redirect"

// Handles email confirmation links (Supabase sends users here)
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get("code")
  // Only same-site paths (no //evil.com, /\evil.com, encoded variants or absolute URLs)
  const next = safeInternalPath(searchParams.get("next"), "/")

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (error) {
      return NextResponse.redirect(
        `${origin}/auth/login?error=${encodeURIComponent("Confirmation link is invalid or has expired. Please try again.")}`
      )
    }
  }

  return NextResponse.redirect(`${origin}${next}`)
}
