// Portals share one codebase and one Supabase project but never data:
//   Houseware → schema "public",  paths at the root
//   Cookers   → schema "cooker",  every path under /cookers
// The middleware turns the URL prefix into the x-portal header; everything else follows from that.
// Safe to import from client, server and middleware code (no server-only imports here).

export type Portal = "houseware" | "cooker"

export const COOKER_PREFIX = "/cookers"
export const PORTAL_HEADER = "x-portal"

export const schemaFor = (portal: Portal) => (portal === "cooker" ? "cooker" : "public")

export const portalFromHeader = (value: string | null | undefined): Portal =>
  value === "cooker" ? "cooker" : "houseware"

export function isCookerPath(pathname: string) {
  return pathname === COOKER_PREFIX || pathname.startsWith(`${COOKER_PREFIX}/`)
}

/** "/cookers/orders" → "/orders", "/cookers" → "/" (the path the app's pages actually live at) */
export function stripPortalPrefix(pathname: string) {
  if (!isCookerPath(pathname)) return pathname
  return pathname.slice(COOKER_PREFIX.length) || "/"
}

/** Put an in-app path inside the portal. Absolute URLs, hashes and already-prefixed paths are left alone. */
export function portalHref(portal: Portal, href: string): string {
  if (portal !== "cooker") return href
  if (!href.startsWith("/") || href.startsWith("//")) return href
  if (href === COOKER_PREFIX || href.startsWith(`${COOKER_PREFIX}/`) || href.startsWith(`${COOKER_PREFIX}?`)) return href
  return href === "/" ? COOKER_PREFIX : `${COOKER_PREFIX}${href}`
}

/** Storage buckets are per portal too (cooker files never sit beside Houseware files). */
export const bucketFor = (portal: Portal, bucket: string) => (portal === "cooker" ? `cooker-${bucket}` : bucket)

/**
 * Every route entry to invalidate for a page path. Both portals are served by the same page files
 * (Cookers is a rewrite of /cookers/x → /x), so the page path itself is always included; the
 * /cookers/... path is added for the Cookers portal so a cached copy under the visible URL refreshes too.
 */
export function pathsToRevalidate(path: string, portals: Portal[]): string[] {
  const out = new Set<string>([path])
  if (portals.includes("cooker")) out.add(portalHref("cooker", path))
  return [...out]
}
