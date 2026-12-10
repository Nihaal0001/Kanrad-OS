import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { isRequestId, requestKey } from "@/lib/request-key"

/** Extra field every protected create action accepts: the form's per-submission request ID. */
export type WithRequestId = { request_id?: string }

export const ALREADY_SAVED_MESSAGE = "This was already saved. Check the list before submitting again."
/** A claim that never finished (server crash) can be taken over after this long. */
export const STALE_CLAIM_SECONDS = 600

/**
 * At-most-once execution per submission.
 *
 * The form gives each submission a request ID: the SAME ID when the same submission is retried or
 * double-clicked, a NEW ID for a separate intentional submission (even with identical contents).
 * The ID is claimed in the database (primary key) before the write runs:
 *   - first request claims it and runs; concurrent/repeat requests with that ID get "already saved";
 *   - if the write fails (error result or exception) the claim is released, so a retry works;
 *   - claims are per portal (each portal's own schema table), so IDs never cross portals.
 * Calls without a request ID (server-side callers) run unprotected, exactly as before.
 *
 * Limit: the claim and the business write are separate round trips (PostgREST has no multi-statement
 * transaction), so they are not one atomic unit. A crash between "write committed" and the end of the
 * request leaves the claim in place, which errs on the side of NOT duplicating.
 */
export async function withRequestId<A extends WithRequestId, R extends object>(
  action: string,
  arg: A,
  run: (arg: Omit<A, "request_id">) => Promise<R>
): Promise<R> {
  const { request_id, ...rest } = arg
  if (!isRequestId(request_id)) return run(rest)

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return run(rest) // the action itself reports "Not authenticated"

  const admin = createAdminClient()
  const key = requestKey(user.id, action, request_id)
  const cutoff = new Date(Date.now() - STALE_CLAIM_SECONDS * 1000).toISOString()

  let claimed = false
  const { error: insertError } = await admin.from("request_dedupe").insert({ key })
  if (!insertError) {
    claimed = true
  } else if (insertError.code === "23505") {
    const { data: taken } = await admin
      .from("request_dedupe").update({ created_at: new Date().toISOString() })
      .eq("key", key).lt("created_at", cutoff).select("key")
    if (!taken || taken.length === 0) return { error: ALREADY_SAVED_MESSAGE, alreadySaved: true } as unknown as R
    claimed = true
  } else {
    console.error("[withRequestId] claim failed, running without protection:", insertError.message)
  }

  const release = async () => { if (claimed) await admin.from("request_dedupe").delete().eq("key", key) }
  try {
    const result = await run(rest)
    if ("error" in result && result.error) await release()
    return result
  } catch (err) {
    await release()
    throw err
  }
}

/** Housekeeping: drop claims older than a day. */
export async function pruneRequestClaims(): Promise<void> {
  const admin = createAdminClient()
  await admin.from("request_dedupe").delete().lt("created_at", new Date(Date.now() - 86400000).toISOString())
}
