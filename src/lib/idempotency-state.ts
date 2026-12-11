export type ClaimRow = { status: "in_progress" | "completed" | "failed"; updated_at: string; result?: unknown }
export type ClaimDecision = "return-result" | "processing" | "takeover"

/**
 * What to do when a request ID has already been claimed.
 *   completed   -> hand back what was created (never run again)
 *   in_progress -> another request is working on it: say so, unless it has gone stale (server crashed) -> takeover
 *   failed      -> the earlier attempt did not write anything: run again under the same ID
 */
export function decideClaim(row: ClaimRow, nowMs: number, staleSeconds: number): ClaimDecision {
  if (row.status === "completed") return "return-result"
  if (row.status === "failed") return "takeover"
  return nowMs - new Date(row.updated_at).getTime() >= staleSeconds * 1000 ? "takeover" : "processing"
}
