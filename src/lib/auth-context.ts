import { cache } from "react"

import { createClient } from "@/lib/supabase/server"

/**
 * Request-scoped auth/profile lookup shared by the dashboard layout and pages.
 * React's cache prevents repeated Supabase round trips during one navigation.
 */
export const getCurrentUser = cache(async () => {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return user
})

export const getCurrentProfile = cache(async () => {
  const user = await getCurrentUser()
  if (!user) return { user: null, profile: null }

  const supabase = await createClient()
  const fields = "id, full_name, role, avatar_url, department, is_active"
  const { data: profileByAuthId, error: authProfileError } = await supabase
    .from("profiles")
    .select(fields)
    .eq("auth_id", user.id)
    .maybeSingle()
  if (authProfileError) throw new Error(authProfileError.message)

  if (profileByAuthId || !user.email) {
    return { user, profile: profileByAuthId?.is_active === false ? null : profileByAuthId }
  }

  // One-time fallback for older profiles that predate auth_id linking.
  const { data: profileByEmail, error: emailProfileError } = await supabase
    .from("profiles")
    .select(fields)
    .eq("email", user.email)
    .maybeSingle()
  if (emailProfileError) throw new Error(emailProfileError.message)

  if (profileByEmail && profileByEmail.is_active !== false) {
    await supabase
      .from("profiles")
      .update({ auth_id: user.id })
      .eq("id", profileByEmail.id)
  }

  return { user, profile: profileByEmail?.is_active === false ? null : profileByEmail }
})
