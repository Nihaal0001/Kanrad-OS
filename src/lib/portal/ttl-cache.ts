import type { Portal } from "@/lib/portal/shared"

/** In-memory cache with one slot PER PORTAL, so one portal's data is never served to the other. */
export function createPortalTtlCache<T>(ttlMs: number) {
  const slots = new Map<Portal, { data: T; at: number }>()
  return {
    get(portal: Portal, now = Date.now()): T | undefined {
      const e = slots.get(portal)
      return e && now - e.at < ttlMs ? e.data : undefined
    },
    set(portal: Portal, data: T, now = Date.now()) {
      slots.set(portal, { data, at: now })
    },
    clear(portal: Portal) {
      slots.delete(portal)
    },
  }
}
