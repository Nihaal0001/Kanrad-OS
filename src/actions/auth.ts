"use server"

import { redirectTo } from "@/lib/portal/redirect"
import { createClient } from "@/lib/supabase/server"

export async function logout() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  return redirectTo("/auth/login")
}
