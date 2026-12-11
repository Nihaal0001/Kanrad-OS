"use server"

import { redirectTo } from "@/lib/portal/redirect"
import { createClient } from "@/lib/supabase/server"
import { rateLimit } from "@/lib/rate-limit"
import { getPortal } from "@/lib/portal/server"

export async function login(formData: FormData) {
  const email = (formData.get("email") as string).trim().toLowerCase()
  const password = formData.get("password") as string

  // Rate limit: 5 attempts per minute per email
  if (!rateLimit(`login:${email}`, 5, 60_000)) {
    return redirectTo(`/auth/login?error=${encodeURIComponent("Too many login attempts. Please wait a minute and try again.")}`)
  }

  const supabase = await createClient()
  const { data: signIn, error } = await supabase.auth.signInWithPassword({ email, password })

  if (error) {
    return redirectTo(`/auth/login?error=${encodeURIComponent("Invalid email or password.")}`)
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
    return redirectTo(`/auth/login?error=${encodeURIComponent("This account does not have access to this section.")}`)
  }

  return redirectTo("/")
}
