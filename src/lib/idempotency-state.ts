export type ClaimRow = { status: "in_progress" | "completed" | "failed"; updated_at: string; result?: unknown }
export type ClaimDecision = "return-result" | "processing" | "review" | "takeover"

/**
 * What to do when a request ID has already been claimed.
 *   completed   -> hand back what was created (never run again)
 *   in_progress -> wait if fresh; review if stale. A crash does not prove the write rolled back.
 *   failed      -> the earlier attempt did not write anything: run again under the same ID
 */
export function decideClaim(row: ClaimRow, nowMs: number, staleSeconds: number): ClaimDecision {
  if (row.status === "completed") return "return-result"
  if (row.status === "failed") return "takeover"
  const updated = Date.parse(row.updated_at)
  return !Number.isFinite(updated) || nowMs - updated >= staleSeconds * 1000 ? "review" : "processing"
}
