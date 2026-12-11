import { createServerClient } from "@supabase/ssr"
import { cookies } from "next/headers"
import { NextRequest, NextResponse } from "next/server"

import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/config"
import { getPortal } from "@/lib/portal/server"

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

  const portal = await getPortal()
  const { data: profile, error: profileError } = await supabase
    .schema(portal === "cooker" ? "cooker" : "public")
    .from("profiles")
    .select("id")
    .eq("auth_id", signIn.user.id)
    .eq("is_active", true)
    .maybeSingle()
  if (profileError || !profile) {
    await supabase.auth.signOut()
    return NextResponse.json({ error: profileError
      ? "Unable to verify section access. Please try again."
      : `This account does not have access to ${portal === "cooker" ? "Cookers" : "Houseware"}.` }, { status: 403 })
  }

  return NextResponse.json({ ok: true })
}
