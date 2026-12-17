import { createServerClient } from "@supabase/ssr"
import { cookies } from "next/headers"
import { NextRequest, NextResponse } from "next/server"

import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/config"
import { getPortal } from "@/lib/portal/server"
import { loginPortals, portalHome } from "@/lib/login-routing"

export async function POST(request: NextRequest) {
  const { email, password } = await request.json()

  const cookieStore = await cookies()

  const supabase = createServerClient(supabaseUrl(), supabaseAnonKey(), {
    cookies: {
      getAll() { return cookieStore.getAll() },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) =>
          cookieStore.set(name, value, options)
        )
      },
    },
  })

  const { data: signIn, error } = await supabase.auth.signInWithPassword({ email, password })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 401 })
  }

  // A fresh login must not inherit location or membership proofs from a prior login.
  for (const cookie of cookieStore.getAll()) {
    if (cookie.name.startsWith("kp_geo_") || cookie.name.startsWith("kp_access_")) cookieStore.delete(cookie.name)
  }

  const requestedPortal = await getPortal()
  const lookup = (schema: "public" | "cooker") => supabase
    .schema(schema)
    .from("profiles")
    .select("id")
    .eq("auth_id", signIn.user.id)
    .eq("is_active", true)
    .maybeSingle()
  const [houseware, cooker] = await Promise.all([
    requestedPortal === "cooker" ? Promise.resolve(null) : lookup("public"),
    lookup("cooker"),
  ])
  if (houseware?.error || cooker.error) {
    await supabase.auth.signOut()
    return NextResponse.json({ error: "Unable to verify section access. Please try again." }, { status: 403 })
  }

  const portals = loginPortals(!!houseware?.data, !!cooker.data, requestedPortal)
  if (!portals.length) {
    await supabase.auth.signOut()
    return NextResponse.json({ error: "This account does not have access to either section." }, { status: 403 })
  }

  return NextResponse.json({ ok: true, portals, destination: portals.length === 1 ? portalHome(portals[0]) : null })
}
