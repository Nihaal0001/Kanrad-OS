import type { Portal } from "@/lib/portal/shared"

/** A Cooker-prefixed login remains Cooker-specific; the common login sees both memberships. */
export function loginPortals(houseware: boolean, cooker: boolean, requested: Portal): Portal[] {
  if (requested === "cooker") return cooker ? ["cooker"] : []
  return [houseware && "houseware", cooker && "cooker"].filter((portal): portal is Portal => !!portal)
}

export function portalHome(portal: Portal): string {
  return portal === "cooker" ? "/cookers" : "/"
}
