import { redirectTo } from "@/lib/portal/redirect"
import { getPortal, runInPortal } from "@/lib/portal/server"
import { getUnreadCount } from "@/actions/notifications"
import { getRolePermissions } from "@/actions/users"
import { DashboardShell } from "@/components/layout/dashboard-shell"
import { getCurrentProfile } from "@/lib/auth-context"
import { createClient } from "@/lib/supabase/server"

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const authPromise = getCurrentProfile()
  const unreadCountPromise = getUnreadCount()
  const { user, profile } = await authPromise

  if (!user) {
    return redirectTo("/auth/login")
  }

  const portal = await getPortal()
  if (!profile) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-semibold">No access to {portal === "cooker" ? "Cookers" : "Houseware"}</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          This login ({user.email}) has not been given access to this section. Ask an admin to add you.
        </p>
        {/* A full page load is needed to change portal schemas. */}
        <a href={portal === "cooker" ? "/" : "/cookers"} className="text-sm underline underline-offset-4">Try the other section</a>
      </div>
    )
  }

  const role = profile?.role ?? "worker"
  // Admins get full access via role; non-admins use their department field directly
  let allowedPermissions: string[]
  if (role === "admin") {
    allowedPermissions = await getRolePermissions(role)
  } else {
    const dept = profile?.department ?? ""
    allowedPermissions = dept ? dept.split(",").map((d: string) => d.trim()).filter(Boolean) : await getRolePermissions(role)
  }

  const unreadCount = await unreadCountPromise
  const supabase = await createClient()
  const { data: otherProfile } = await runInPortal(portal === "cooker" ? "houseware" : "cooker", () => supabase
    .from("profiles")
    .select("id")
    .eq("auth_id", user.id)
    .eq("is_active", true)
    .maybeSingle())

  return (
    <DashboardShell
      unreadCount={unreadCount}
      userProfile={profile ?? { id: user.id, full_name: user.email ?? "User", role: "worker", avatar_url: null }}
      allowedPermissions={allowedPermissions}
      canSwitchSection={!!otherProfile}
    >
      {children}
    </DashboardShell>
  )
}
