import { AsyncLocalStorage } from "node:async_hooks"
import { headers } from "next/headers"

import { PORTAL_HEADER, portalFromHeader, schemaFor, type Portal } from "@/lib/portal/shared"
import { fetchReadWithRetry } from "@/lib/read-fetch"

// Cached reads run outside the request, where headers() is not allowed, so the cache wrapper
// carries the portal in here instead.
const portalStore = new AsyncLocalStorage<Portal>()

export function runInPortal<T>(portal: Portal, fn: () => T): T {
  return portalStore.run(portal, fn)
}

/** Which portal this request belongs to. Set only by the middleware from the URL path. */
export async function getPortal(): Promise<Portal> {
  const stored = portalStore.getStore()
  if (stored) return stored
  try {
    return portalFromHeader((await headers()).get(PORTAL_HEADER))
  } catch {
    // Outside a request (build, scripts) there is no portal — Houseware, as before
    return "houseware"
  }
}

/**
 * fetch for every Supabase client: pick the Postgres schema per request.
 * This is the one place that decides which portal's tables a query hits.
 */
export const portalFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  if (!url.includes("/rest/v1/")) return fetch(input, init)

  const schema = schemaFor(await getPortal())
  const merged = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  merged.set("Accept-Profile", schema) // reads
  merged.set("Content-Profile", schema) // writes
  return fetchReadWithRetry(input, { ...init, headers: merged })
}
