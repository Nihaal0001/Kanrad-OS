/** Retry one transient read failure. Never replay a write or an aborted request. */
export async function fetchReadWithRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  fetcher: typeof fetch = fetch,
  pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 250))
): Promise<Response> {
  const request = input instanceof Request ? input : null
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase()
  if (method !== "GET" && method !== "HEAD") return fetcher(input, init)
  const signal = init?.signal ?? request?.signal

  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetcher(input, init)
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
