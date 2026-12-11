// Client side: one request ID per submission, reused on retry, new for the next intentional submission.
const current = new Map<string, { id: string; at: number }>()
const MAX_AGE_MS = 120_000

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0
        return (c === "x" ? r : (r & 0x3) | 0x8).toString(16)
      })
}

/** The ID for the submission in progress for this action. */
export function requestIdFor(action: string): string {
  const e = current.get(action)
  if (e && Date.now() - e.at < MAX_AGE_MS) return e.id
  const id = newId()
  current.set(action, { id, at: Date.now() })
  return id
}

/** Call after the submission is known to be saved: the next submission gets a fresh ID. */
export function completeRequest(action: string): void {
  current.delete(action)
}

/** Run a create action with this submission's request ID; rotate the ID once it is saved. */
export async function submitOnce<R>(action: string, call: (requestId: string) => Promise<R>): Promise<R> {
  const result = await call(requestIdFor(action))
  const r = result as unknown as { error?: unknown; alreadySaved?: boolean } | null
  if (!r || typeof r !== "object" || !r.error || r.alreadySaved) completeRequest(action)
  return result
}
