import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { isRequestId, requestKey } from "@/lib/request-key"
import { decideClaim, type ClaimRow } from "@/lib/idempotency-state"

/** Extra field every protected create action accepts: the form's per-submission request ID. */
export type WithRequestId = { request_id?: string }

export const ALREADY_SAVED_MESSAGE = "This was already saved. Check the list before submitting again."
export const STILL_PROCESSING_MESSAGE = "This is still being saved. Wait a moment, then check the list before submitting again."
/** A claim that never finished (server crash) can be recovered after this long. */
export const STALE_CLAIM_SECONDS = 120
const MAX_STORED_RESULT_BYTES = 8000

/**
 * At-most-once execution per submission, with an honest record of what happened.
 *
 * The form gives each submission a request ID: the SAME ID when the same submission is retried or
 * double-clicked, a NEW ID for a separate intentional submission (even with identical contents).
 * The ID is claimed in the database (primary key) before the write runs, and the claim row says:
 *   in_progress -> the write has started and is not confirmed. A retry is told it is "still being saved"
 *                  and is NEVER told it was saved. If the server crashed, the claim goes stale after
 *                  STALE_CLAIM_SECONDS and the next retry takes it over and runs again.
 *   completed   -> the write finished; the created record's type and id (and the returned result) are stored,
 *                  so a retry gets the SAME record back instead of an error or a second copy.
 *   failed      -> the write failed; a retry with the same ID runs again.
 * Claims are per portal (each portal's own schema table), so IDs never cross portals.
 * Calls without a request ID (server-side callers) run unprotected, exactly as before.
 *
 * Limit: the claim, the business write and the "completed" update are separate round trips (PostgREST has no
 * multi-statement transaction). If the server dies AFTER the write committed but BEFORE "completed" is stored,
 * the row stays in_progress; after STALE_CLAIM_SECONDS a retry would run the write again (a possible duplicate,
 * never a false "saved" message). A database function that does claim + write + completion in one transaction
 * closes this gap and is the intended next step for the highest-risk financial creates.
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
  const nowIso = () => new Date().toISOString()

  let claimed = false
  const { error: insertError } = await admin.from("request_dedupe").insert({ key, action, status: "in_progress" })
  if (!insertError) {
    claimed = true
  } else if (insertError.code === "23505") {
    const { data: row } = await admin.from("request_dedupe").select("status, updated_at, result").eq("key", key).maybeSingle()
    if (!row) return { error: STILL_PROCESSING_MESSAGE, processing: true } as unknown as R
    const decision = decideClaim(row as ClaimRow, Date.now(), STALE_CLAIM_SECONDS)
    if (decision === "return-result") {
      if (row.result && typeof row.result === "object") return { ...(row.result as object), alreadySaved: true } as unknown as R
      return { error: ALREADY_SAVED_MESSAGE, alreadySaved: true } as unknown as R // legacy claim without a stored result
    }
    if (decision === "processing") return { error: STILL_PROCESSING_MESSAGE, processing: true } as unknown as R
    // takeover: conditional on the state we read, so only ONE concurrent retry wins
    const { data: won } = await admin.from("request_dedupe")
      .update({ status: "in_progress", updated_at: nowIso(), error: null })
      .eq("key", key).eq("status", row.status).eq("updated_at", row.updated_at).select("key")
    if (!won || won.length === 0) return { error: STILL_PROCESSING_MESSAGE, processing: true } as unknown as R
    claimed = true
  } else {
    console.error("[withRequestId] claim failed, running without protection:", insertError.message)
  }

  const finish = async (patch: Record<string, unknown>) => {
    if (claimed) await admin.from("request_dedupe").update({ ...patch, updated_at: nowIso() }).eq("key", key)
  }
  try {
    const result = await run(rest)
    if ("error" in result && result.error) {
      await finish({ status: "failed", error: String(result.error).slice(0, 300) })
    } else {
      const id = extractRecordId(result)
      const json = JSON.stringify(result)
      await finish({
        status: "completed", result_type: action, result_id: id,
        result: json.length <= MAX_STORED_RESULT_BYTES ? JSON.parse(json) : id ? { data: { id } } : null,
      })
    }
    return result
  } catch (err) {
    await finish({ status: "failed", error: (err instanceof Error ? err.message : "error").slice(0, 300) })
    throw err
  }
}

/** The uuid of the record an action created, when it reports one as `{ data: { id } }` or `{ id }`. */
function extractRecordId(result: object): string | null {
  const r = result as { id?: unknown; data?: { id?: unknown } | null }
  const id = r.data && typeof r.data === "object" ? r.data.id : r.id
  return typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? id : null
}

/** Housekeeping: drop claims older than a day. */
export async function pruneRequestClaims(): Promise<void> {
  const admin = createAdminClient()
  await admin.from("request_dedupe").delete().lt("updated_at", new Date(Date.now() - 86400000).toISOString())
}
