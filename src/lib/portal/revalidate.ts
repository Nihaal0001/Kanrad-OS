import { revalidatePath } from "next/cache"

import { getPortal } from "@/lib/portal/server"
import { pathsToRevalidate } from "@/lib/portal/shared"

/** revalidatePath for the current request's portal (server actions / route handlers with a portal). */
export async function revalidatePortalPath(path: string, type?: "page" | "layout") {
  for (const p of pathsToRevalidate(path, [await getPortal()])) revalidatePath(p, type)
}

/** revalidatePath for both portals (callers with no portal context, e.g. the secret-protected admin hook). */
export function revalidateAllPortalPaths(path: string, type?: "page" | "layout") {
  for (const p of pathsToRevalidate(path, ["houseware", "cooker"])) revalidatePath(p, type)
}
