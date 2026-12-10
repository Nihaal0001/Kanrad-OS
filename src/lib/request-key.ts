import { createHash } from "node:crypto"

/** Stable identity of one logical request: same person + same action + same data = same key. */
export function requestKey(userId: string, action: string, payload: unknown): string {
  const hash = createHash("sha256").update(JSON.stringify(payload ?? null)).digest("hex").slice(0, 32)
  return `${userId}:${action}:${hash}`
}
