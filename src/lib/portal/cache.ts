import { unstable_cache as nextUnstableCache } from "next/cache"

import { getPortal, runInPortal } from "@/lib/portal/server"

type CacheOptions = Parameters<typeof nextUnstableCache>[2]

/**
 * Drop-in for next/cache's unstable_cache that never shares an entry between portals:
 * the portal is part of the cache key, and the cached function runs inside that portal.
 * Tags stay shared, so revalidateTag("materials") refreshes both — safe, never stale.
 */
export function unstable_cache<Args extends unknown[], R>(
  fn: (...args: Args) => Promise<R>,
  keyParts?: string[],
  options?: CacheOptions
): (...args: Args) => Promise<R> {
  return async (...args: Args) => {
    const portal = await getPortal()
    const cached = nextUnstableCache(
      (...a: Args) => runInPortal(portal, () => fn(...a)),
      [...(keyParts ?? []), `portal:${portal}`],
      options
    )
    return cached(...args)
  }
}
