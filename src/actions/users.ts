"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { unstable_cache } from "@/lib/portal/cache"
import { createClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { userRoles, type UserRole } from "@/lib/constants"
import { DEFAULT_ROLE_PERMISSIONS } from "@/lib/permissions"
import { logAudit } from "@/actions/audit"
import { getPortal, runInPortal } from "@/lib/portal/server"

import type { UserRow } from "@/lib/validators/users"
export type { UserRow } from "@/lib/validators/users"

/** Id of an existing login by email (logins are shared by both portals). */
async function findLoginIdByEmail(adminClient: ReturnType<typeof createAdminClient>, email: string): Promise<string | null> {
  const wanted = email.trim().toLowerCase()
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 200 })
    if (error || !data.users.length) return null
    const hit = data.users.find((u) => u.email?.toLowerCase() === wanted)
    if (hit) return hit.id
    if (data.users.length < 200) return null
  }
  return null
}

export async function createUser(data: {
  full_name: string
  email: string
  password: string
  phone?: string
  is_admin: boolean
  departments: string[]
}): Promise<{ error?: string } | { success: boolean }> {
  const auth = await requireAdmin()
  if ("error" in auth) return auth

  // Validate everything BEFORE any write, so a bad request can never leave half a user behind
  const full_name = (data.full_name ?? "").trim()
  const email = (data.email ?? "").trim().toLowerCase()
  if (full_name.length < 2) return { error: "Enter the person's full name." }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: "Enter a valid email address." }
  if ((data.password ?? "").length < 8) return { error: "The password must be at least 8 characters." }
  if (!Array.isArray(data.departments)) return { error: "Choose valid departments." }

  const adminClient = createAdminClient()
  const portal = await getPortal()

  const { data: authData, error: authError } = await adminClient.auth.admin.createUser({
    email,
    password: data.password,
    email_confirm: true,
    user_metadata: { full_name },
  })

  // The email already has a login (logins are shared across portals): give that login access to THIS
  // portal instead of failing. Its password is left alone.
  let loginId: string
  let existingLogin = false
  if (authError) {
    const existingId = /already|registered|exists/i.test(authError.message) ? await findLoginIdByEmail(adminClient, email) : null
    if (!existingId) {
      console.error("[createUser] login creation failed:", authError.message)
      return { error: "Could not create the login. Check the email address and try again." }
    }
    loginId = existingId
    existingLogin = true
  } else {
    loginId = authData.user.id
  }

  const role = data.is_admin ? "admin" : "worker"
  const fields = {
    full_name,
    email,
    role,
    phone: data.phone || null,
    department: data.departments.length > 0 ? data.departments.join(",") : null,
    is_active: true,
  }

  // The unique index on auth_id is partial (WHERE auth_id IS NOT NULL), so ON CONFLICT (auth_id) is
  // not valid here. Look the profile up and update it, or insert it (the sign-up trigger may have
  // created one already).
  let profileError: { message: string } | null = null
  const { data: existing, error: lookupError } = await adminClient
    .from("profiles").select("id").eq("auth_id", loginId).maybeSingle()
  if (lookupError) {
    profileError = lookupError
  } else if (existing) {
    profileError = (await adminClient.from("profiles").update(fields).eq("id", existing.id)).error
  } else {
    profileError = (await adminClient.from("profiles").insert({ auth_id: loginId, ...fields })).error
  }

  if (profileError) {
    console.error("[createUser] profile write failed:", profileError.message)
    // Compensate: a login we just created must not be left without a working profile
    if (!existingLogin) {
      await adminClient.from("profiles").delete().eq("auth_id", loginId)
      if (portal === "cooker") await runInPortal("houseware", () => createAdminClient().from("profiles").delete().eq("auth_id", loginId))
      await adminClient.auth.admin.deleteUser(loginId)
    }
    return {
      error: /duplicate|unique/i.test(profileError.message)
        ? "A user with this email already exists in this portal."
        : "Could not finish creating the user, so nothing was saved. Please try again.",
    }
  }

  // A brand-new login created from the Cookers portal must not become a Houseware user: the sign-up
  // trigger gives every new login a Houseware profile, so remove that one.
  if (portal === "cooker" && !existingLogin) {
    const { error: housewareCleanupError } = await runInPortal("houseware", () =>
      createAdminClient().from("profiles").delete().eq("auth_id", loginId)
    )
    if (housewareCleanupError) {
      console.error("[createUser] could not remove automatic Houseware membership:", housewareCleanupError.message)
      await adminClient.from("profiles").delete().eq("auth_id", loginId)
      await adminClient.auth.admin.deleteUser(loginId)
      return { error: "Could not keep this login Cookers-only. Nothing was saved; please try again." }
    }
  }

  revalidateTag("users", {})
  revalidateTag("permissions", {})
  revalidateTag("workers", {})
  revalidatePath("/hr")
  revalidatePath("/hr/attendance")
  revalidatePath("/hr/payroll")
  revalidatePath("/users")

  await logAudit({
    entityType: "user",
    entityId: loginId,
    entityLabel: full_name,
    action: "created",
    newValues: { email, role, departments: data.departments },
  })

  return { success: true }
}

// Finding #3 — admin-only helper; checks role via profiles table
async function requireAdmin(): Promise<{ supabase: Awaited<ReturnType<typeof createClient>>; userId: string } | { error: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: "Not authenticated" }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("auth_id", user.id)
    .maybeSingle()

  if (profile?.role !== "admin") return { error: "Forbidden: admin only" }
  return { supabase, userId: user.id }
}

export const getUsers = unstable_cache(
  async (): Promise<UserRow[]> => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name, email, role, department, is_active, created_at")
      // Only real login accounts (created via Add User) — excludes the plain
      // payroll/attendance worker rows bulk-added from HR (createWorkers),
      // which have no auth_id and can never sign in.
      .not("auth_id", "is", null)
      .order("full_name")

    if (error) throw new Error(error.message)
    return (data ?? []) as UserRow[]
  },
  ["users"],
  { tags: ["users"], revalidate: 300 }
)

export async function updateUserRole(
  id: string,
  role: string
): Promise<{ error?: string } | { success: boolean }> {
  if (!userRoles.includes(role as UserRole)) return { error: "Invalid role" }

  const auth = await requireAdmin()
  if ("error" in auth) return auth
  const { supabase } = auth

  const { error } = await supabase.from("profiles").update({ role }).eq("id", id)
  if (error) return { error: error.message }

  revalidateTag("users", {})
  revalidateTag("permissions", {})
  revalidateTag("workers", {})
  revalidatePath("/hr")
  revalidatePath("/hr/attendance")
  revalidatePath("/hr/payroll")
  revalidatePath("/users")

  await logAudit({ entityType: "user", entityId: id, action: "updated", newValues: { role } })

  return { success: true }
}

export async function toggleUserActive(
  id: string,
  is_active: boolean
): Promise<{ error?: string } | { success: boolean }> {
  const auth = await requireAdmin()
  if ("error" in auth) return auth
  const { supabase } = auth

  const { error } = await supabase.from("profiles").update({ is_active }).eq("id", id)
  if (error) return { error: error.message }

  revalidateTag("users", {})
  revalidateTag("permissions", {})
  revalidateTag("workers", {})
  revalidatePath("/hr")
  revalidatePath("/hr/attendance")
  revalidatePath("/hr/payroll")
  revalidatePath("/users")

  await logAudit({ entityType: "user", entityId: id, action: "updated", newValues: { is_active } })

  return { success: true }
}

// ── Role permissions (DB-backed) ────────────────────────────────────────────

export const getAllRolePermissions = unstable_cache(
  async (): Promise<Record<string, string[]>> => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("role_permissions")
      .select("role, permission")

    if (error) {
      return Object.fromEntries(
        userRoles.map((r) => [r, [...(DEFAULT_ROLE_PERMISSIONS[r] ?? [])]])
      )
    }

    const result: Record<string, string[]> = Object.fromEntries(userRoles.map((r) => [r, []]))
    for (const row of data ?? []) {
      result[row.role] ??= []
      result[row.role].push(row.permission)
    }
    return result
  },
  ["all-role-permissions"],
  { tags: ["permissions"], revalidate: 300 }
)

export const getRolePermissions = unstable_cache(
  async (role: string): Promise<string[]> => {
    const supabase = createAdminClient()
    const { data, error } = await supabase
      .from("role_permissions")
      .select("permission")
      .eq("role", role)

    if (error) return [...(DEFAULT_ROLE_PERMISSIONS[role as UserRole] ?? [])]
    return data?.map((r) => r.permission) ?? []
  },
  ["role-permissions"],
  { tags: ["permissions"], revalidate: 300 }
)

export async function updateUserDepartments(
  id: string,
  departments: string[]
): Promise<{ error?: string } | { success: boolean }> {
  const auth = await requireAdmin()
  if ("error" in auth) return auth
  const { supabase } = auth

  const { error } = await supabase
    .from("profiles")
    .update({ department: departments.length > 0 ? departments.join(",") : null })
    .eq("id", id)

  if (error) return { error: error.message }
  revalidateTag("users", {})
  revalidatePath("/users")

  await logAudit({ entityType: "user", entityId: id, action: "updated", newValues: { departments } })

  return { success: true }
}

export async function toggleRolePermission(
  role: string,
  permission: string,
  enabled: boolean
): Promise<{ error?: string } | { success: boolean }> {
  // Guard: admin must always keep user management access
  if (role === "admin" && permission === "users" && !enabled) {
    return { error: "Cannot remove User Management from Admin — this would lock everyone out." }
  }

  const auth = await requireAdmin()
  if ("error" in auth) return auth
  const { supabase } = auth

  if (enabled) {
    const { error } = await supabase
      .from("role_permissions")
      .upsert({ role, permission }, { onConflict: "role,permission" })
    if (error) return { error: error.message }
  } else {
    const { error } = await supabase
      .from("role_permissions")
      .delete()
      .eq("role", role)
      .eq("permission", permission)
    if (error) return { error: error.message }
  }

  revalidateTag("permissions", {})
  revalidatePath("/", "layout")

  await logAudit({
    entityType: "role_permission",
    entityId: role,
    entityLabel: role,
    action: "updated",
    newValues: { permission, enabled },
  })

  return { success: true }
}
