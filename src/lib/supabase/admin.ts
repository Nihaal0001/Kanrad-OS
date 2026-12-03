import { createClient } from "@supabase/supabase-js"

import { portalFetch } from "@/lib/portal/server"

// Admin client with service role key — bypasses RLS, server-side only
export function createAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false }, global: { fetch: portalFetch } }
  )
}
