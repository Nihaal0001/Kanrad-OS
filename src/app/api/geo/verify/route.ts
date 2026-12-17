import { NextResponse, type NextRequest } from "next/server"

import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { getPortal } from "@/lib/portal/server"
import { geoCookieName, makeGeoToken, hasValidGeoToken, loginSessionId, GEO_COOKIE_MAX_AGE_SECONDS } from "@/lib/portal/access-cookie"
import { checkInsideFactory, isGateActive, type FactoryLocation } from "@/lib/geo-gate"
import { logAudit } from "@/actions/audit"

// Issues the "inside the factory" token. Admins and an unset factory location pass without GPS.
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 })
  const { data: { session } } = await supabase.auth.getSession()
  const sessionId = loginSessionId(session?.access_token, user.id)
  if (!sessionId) return NextResponse.json({ ok: false, error: "Please sign in again to verify your login session." }, { status: 401 })

  const portal = await getPortal()
  if (await hasValidGeoToken(request.cookies.get(geoCookieName(portal))?.value, user.id, portal, sessionId)) {
    return NextResponse.json({ ok: true })
  }
  const issue = async () => {
    const res = NextResponse.json({ ok: true })
    res.cookies.set(geoCookieName(portal), await makeGeoToken(user.id, portal, sessionId), {
      httpOnly: true, sameSite: "lax", secure: request.nextUrl.protocol === "https:", path: "/", maxAge: GEO_COOKIE_MAX_AGE_SECONDS,
    })
    return res
  }

  const { data: profile } = await supabase.from("profiles").select("role, full_name").eq("auth_id", user.id).maybeSingle()
  if (profile?.role === "admin") return issue()

  const admin = createAdminClient()
  const { data: setting } = await admin.from("app_settings").select("value").eq("key", "office_location").maybeSingle()
  const loc = (setting?.value ?? null) as FactoryLocation | null
  if (!isGateActive(loc)) return issue()

  let body: { lat?: unknown; long?: unknown; accuracy?: unknown; probe?: unknown } = {}
  try { body = await request.json() } catch { /* treated as no reading */ }
  // Probe: "does this person need a GPS reading at all?" — answered without logging a block
  if (body.probe === true) return NextResponse.json({ ok: false, needLocation: true })
  const verdict = checkInsideFactory(loc, Number(body.lat), Number(body.long), Number(body.accuracy ?? 0))
  if (verdict.ok) return issue()

  await logAudit({
    entityType: "geo_block",
    entityLabel: profile?.full_name ?? user.email ?? user.id,
    action: "rejected",
    newValues: { reason: verdict.reason, distance_m: verdict.distance ? Math.round(verdict.distance) : null },
  })
  return NextResponse.json(
    { ok: false, reason: verdict.reason, distance: verdict.distance ? Math.round(verdict.distance) : null },
    { status: 403 }
  )
}
