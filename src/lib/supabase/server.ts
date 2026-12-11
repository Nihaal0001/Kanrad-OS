import { createServerClient } from "@supabase/ssr"
import { cookies } from "next/headers"

import { portalFetch } from "@/lib/portal/server"
import { supabaseUrl, supabaseAnonKey } from "@/lib/supabase/config"

export async function createClient() {
  const cookieStore = await cookies()

  return createServerClient(
    supabaseUrl(),
    supabaseAnonKey(),
    {
      global: { fetch: portalFetch },
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing sessions.
          }
        },
      },
    }
  )
}
