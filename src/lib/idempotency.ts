import { requestKey } from "@/lib/request-key"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"

/** A second identical request inside this window is treated as an accidental duplicate. */
export const DUPLICATE_WINDOW_SECONDS = 20
export const DUPLICATE_MESSAGE = "This was already submitted a moment ago, so it was not saved twice."

/**
 * Run a create action at most once per identical request inside the duplicate window.
 * - The first request claims the key and runs; concurrent/rapid repeats are refused.
 * - If the first request fails (returns an error or throws) its key is released, so a retry works.
 * - Keys are scoped to the portal's own schema through the portal-aware admin client.
 * Falls open (just runs) if the claim table cannot be reached, so a hiccup never blocks real work.
 */
export async function withDedupe<R extends object>(
  action: string,
  payload: unknown,
  run: () => Promise<R>
): Promise<R> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return run() // the action itself reports "Not authenticated"

  const admin = createAdminClient()
  const key = requestKey(user.id, action, payload)
  const cutoff = new Date(Date.now() - DUPLICATE_WINDOW_SECONDS * 1000).toISOString()

  let claimed = false
  const { error: insertError } = await admin.from("request_dedupe").insert({ key })
  if (!insertError) {
    claimed = true
  } else if (insertError.code === "23505") {
    // Key exists: only an old (expired) claim may be taken over, atomically
    const { data: taken } = await admin
      .from("request_dedupe").update({ created_at: new Date().toISOString() })
      .eq("key", key).lt("created_at", cutoff).select("key")
    if (!taken || taken.length === 0) return { error: DUPLICATE_MESSAGE } as unknown as R
    claimed = true
  } else {
    console.error("[withDedupe] claim failed, running without protection:", insertError.message)
  }

  const release = async () => { if (claimed) await admin.from("request_dedupe").delete().eq("key", key) }
  try {
    const result = await run()
    if ("error" in result && result.error) await release()
    return result
  } catch (err) {
    await release()
    throw err
  }
}

/** Housekeeping: drop claims older than a day (called from a cron or manually). */
export async function pruneDedupe(): Promise<void> {
  const admin = createAdminClient()
  await admin.from("request_dedupe").delete().lt("created_at", new Date(Date.now() - 86400000).toISOString())
}
