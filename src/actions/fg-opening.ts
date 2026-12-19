"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { getCurrentProfile } from "@/lib/auth-context"
import { createClient } from "@/lib/supabase/server"
import { getPortal } from "@/lib/portal/server"
import { portalHref } from "@/lib/portal/shared"
import { fgOpeningSchema } from "@/lib/validators/fg-opening"

export async function saveFgOpening(input: unknown) {
  const { user, profile } = await getCurrentProfile()
  if (!user || !profile || profile.role !== "admin") return { error: "Only an active admin can enter opening stock." }
  const parsed = fgOpeningSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0].message }
  const supabase = await createClient()
  // Use the caller's session, not service-role credentials. The database checks
  // portal membership/admin role again and commits stock + audit atomically.
  const { data, error } = await supabase.rpc("record_fg_opening", { p_input: parsed.data })
  if (error) return { error: error.message }
  revalidateTag("warehouse_items", { expire: 0 })
  revalidatePath(portalHref(await getPortal(), "/warehouse"))
  return { success: true, count: Number(data) }
}
