import { createClient } from "@supabase/supabase-js"

import { portalFetch } from "@/lib/portal/server"
import { supabaseUrl } from "@/lib/supabase/config"

// Admin client with service role key — bypasses RLS, server-side only
export function createAdminClient() {
  return createClient(
    supabaseUrl(),
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false }, global: { fetch: portalFetch } }
  )
}
