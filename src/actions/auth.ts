"use server"

import { redirectTo } from "@/lib/portal/redirect"
import { createClient } from "@/lib/supabase/server"
import { cookies } from "next/headers"

export async function logout() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  const cookieStore = await cookies()
  for (const cookie of cookieStore.getAll()) {
    if (cookie.name.startsWith("kp_geo_") || cookie.name.startsWith("kp_access_")) cookieStore.delete(cookie.name)
  }
  return redirectTo("/auth/login")
}
