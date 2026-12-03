import { redirect as nextRedirect } from "next/navigation"

import { getPortal } from "@/lib/portal/server"
import { portalHref } from "@/lib/portal/shared"

/** Server-side redirect that stays inside the current portal. Use as: return redirectTo("/x") */
export async function redirectTo(path: string): Promise<never> {
  return nextRedirect(portalHref(await getPortal(), path))
}
