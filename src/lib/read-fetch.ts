/** Bound the entire read (including its single retry). Writes are never replayed. */
export async function fetchReadWithRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  fetcher: typeof fetch = fetch,
  pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 250)),
  timeoutMs = 30_000
): Promise<Response> {
  const request = input instanceof Request ? input : null
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase()
  if (method !== "GET" && method !== "HEAD") return fetcher(input, init)
  const callerSignal = init?.signal ?? request?.signal
  const deadline = AbortSignal.timeout(timeoutMs)
  const signal = callerSignal ? AbortSignal.any([callerSignal, deadline]) : deadline
  const readInit = { ...init, signal }

  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetcher(input, readInit)
      if (attempt > 0 || ![502, 503, 504].includes(response.status) || signal?.aborted) return response
      // Release the failed response before opening the replacement connection.
      await response.body?.cancel().catch(() => undefined)
    } catch (error) {
      if (attempt > 0 || signal?.aborted || !(error instanceof TypeError)) throw error
    }
    await pause()
    signal?.throwIfAborted()
  }
}
