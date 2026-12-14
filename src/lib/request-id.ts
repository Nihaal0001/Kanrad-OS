// Client side: one request ID per submission, reused on retry, new for the next intentional submission.
const current = new Map<string, string>()
const submissionKey = (action: string, scope = "") => JSON.stringify([action, scope])

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0
        return (c === "x" ? r : (r & 0x3) | 0x8).toString(16)
      })
}

/** The ID for the submission in progress for this action. */
export function requestIdFor(action: string, scope = ""): string {
  const key = submissionKey(action, scope)
  const e = current.get(key)
  if (e) return e
  const id = newId()
  current.set(key, id)
  return id
}

/** Call after the submission is known to be saved: the next submission gets a fresh ID. */
export function completeRequest(action: string, scope = ""): void {
  current.delete(submissionKey(action, scope))
}

/** Run a create action with this submission's request ID; rotate the ID once it is saved. */
export async function submitOnce<R>(action: string, call: (requestId: string) => Promise<R>, scope = ""): Promise<R> {
  const id = requestIdFor(action, scope)
  const result = await call(id)
  const r = result as unknown as { error?: unknown; alreadySaved?: boolean } | null
  if (r && typeof r === "object" && !r.error && current.get(submissionKey(action, scope)) === id) completeRequest(action, scope)
  return result
}
