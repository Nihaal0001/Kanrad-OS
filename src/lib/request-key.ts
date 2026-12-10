/** Identity of one user submission: person + action + the submission's own request ID (a UUID made by the form). */
export function requestKey(userId: string, action: string, requestId: string): string {
  return `${userId}:${action}:${requestId}`
}

export const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const isRequestId = (v: unknown): v is string => typeof v === "string" && REQUEST_ID_PATTERN.test(v)
