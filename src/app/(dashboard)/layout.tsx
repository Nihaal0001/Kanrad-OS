import { redirectTo } from "@/lib/portal/redirect"
import { getPortal } from "@/lib/portal/server"
import { getUnreadCount } from "@/actions/notifications"
import { getRolePermissions } from "@/actions/users"
import { DashboardShell } from "@/components/layout/dashboard-shell"
import { getCurrentProfile } from "@/lib/auth-context"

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

  // The Cookers portal only admits people who have a cooker profile. Houseware has always let a
  // login without a profile in as a plain worker; that fallback must never open the Cookers portal.
  if (!profile && (await getPortal()) === "cooker") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-semibold">No access to the Cookers portal</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          This login ({user.email}) has not been given access to Cookers. Ask an admin to add you.
        </p>
        {/* Plain anchor on purpose: a full page load into the Houseware portal */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="text-sm underline underline-offset-4">Go to Houseware</a>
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

  return (
    <DashboardShell
      unreadCount={unreadCount}
      userProfile={profile ?? { id: user.id, full_name: user.email ?? "User", role: "worker", avatar_url: null }}
      allowedPermissions={allowedPermissions}
    >
      {children}
    </DashboardShell>
  )
}
