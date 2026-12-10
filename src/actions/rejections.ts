"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { unstable_cache } from "@/lib/portal/cache"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { logAudit } from "@/actions/audit"
import { rejectionSchema, approveReturnSchema } from "@/lib/validators/rejections"
import type { RejectionFormData, ApproveReturnFormData } from "@/lib/validators/rejections"
import { withRequestId, type WithRequestId } from "@/lib/idempotency"

// ── Queries ──────────────────────────────────────────────────

export const getRejections = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("rejections")
      .select("*")
      .order("created_at", { ascending: false })

    if (error) throw new Error(error.message)
    return data ?? []
  },
  ["rejections"],
  { tags: ["rejections"], revalidate: 60 }
)

export const getRejectionSummary = unstable_cache(
  async () => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("rejections")
      .select("quantity, return_type")

    if (error) return { totalRejected: 0, totalReturned: 0, totalLoss: 0 }

    const rows = data ?? []
    const totalRejected = rows.reduce((acc, r) => acc + (r.quantity ?? 0), 0)
    const totalReturned = rows
      .filter((r) => r.return_type === "return_to_usable" || r.return_type === "saleable")
      .reduce((acc, r) => acc + (r.quantity ?? 0), 0)
    const totalLoss = rows
      .filter((r) => r.return_type === "loss" || r.return_type === "non_saleable")
      .reduce((acc, r) => acc + (r.quantity ?? 0), 0)

    return { totalRejected, totalReturned, totalLoss }
  },
  ["rejections-summary"],
  { tags: ["rejections"], revalidate: 60 }
)

// ── Mutations ────────────────────────────────────────────────

export async function createRejection(formData: RejectionFormData & WithRequestId) {
  return withRequestId("createRejection", formData, (formData) => createRejectionImpl(formData as RejectionFormData))
}

async function createRejectionImpl(formData: RejectionFormData) {
  const validated = rejectionSchema.parse(formData)
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  // created_by references profiles(id), not the auth user id directly.
  const { data: profile } = await supabase.from("profiles").select("id").eq("auth_id", user.id).maybeSingle()

  const { data, error } = await supabase
    .from("rejections")
    .insert({
      stage: validated.stage,
      item_name: validated.item_name,
      quantity: validated.quantity,
      reason: validated.reason,
      notes: validated.notes || null,
      created_by: profile?.id ?? null,
    })
    .select()
    .single()

  if (error) return { error: error.message }

  void logAudit({
    entityType: "rejection",
    entityId: data.id,
    entityLabel: `${validated.item_name} (${validated.stage})`,
    action: "created",
    newValues: { stage: validated.stage, quantity: validated.quantity, reason: validated.reason },
  })

  revalidateTag("rejections", {})
  revalidatePath("/rejections")
  return { data }
}

export async function approveRejectionReturn(id: string, formData: ApproveReturnFormData) {
  const parsed = approveReturnSchema.safeParse(formData)
  if (!parsed.success) return { error: "Choose a valid return type." }
  const validated = parsed.data
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data, error } = await supabase
    .from("rejections")
    .update({ return_type: validated.return_type })
    .eq("id", id)
    .is("return_type", null) // only a pending rejection can be decided, and only once
    .select()
    .maybeSingle()

  if (error) {
    console.error("[approveRejectionReturn] update failed:", error.message)
    return { error: "Could not record the return type. Please try again." }
  }
  if (!data) return { error: "This rejection has already been decided (or no longer exists)." }

  void logAudit({
    entityType: "rejection",
    entityId: id,
    entityLabel: data.item_name,
    action: "updated",
    newValues: { return_type: validated.return_type },
  })

  revalidateTag("rejections", {})
  revalidatePath("/rejections")
  return { data }
}
