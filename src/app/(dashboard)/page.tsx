import {
  ShoppingBag,
  CalendarClock,
  AlertTriangle,
  Factory,
  ArrowRight,
  Plus,
  ClipboardCheck,
  Package,
  FileText,
  ScanLine,
  IndianRupee,
} from "lucide-react"
import Link from "@/components/portal/link"

import { getDashboardStats } from "@/actions/notifications"
import { getRolePermissions } from "@/actions/users"
import { getCurrentProfile } from "@/lib/auth-context"
import { calculateFactoryHealth } from "@/lib/factory-health"
import { redirectTo } from "@/lib/portal/redirect"
import { StatCard } from "@/components/shared/stat-card"
import { StatusBadge } from "@/components/shared/status-badge"
import { PriorityIndicator } from "@/components/shared/priority-indicator"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { AIInsightsPanel } from "@/components/shared/ai-insights-panel"
import { formatDate, formatDateRelative } from "@/lib/utils"
import { cn } from "@/lib/utils"

const QUICK_ACTIONS = [
  { label: "New Order", href: "/orders/new", icon: Plus, permission: "orders" },
  { label: "Mark Attendance", href: "/hr/attendance", icon: ClipboardCheck, permission: "hr" },
  { label: "Purchase Orders", href: "/inventory/purchase-orders", icon: Package, permission: "inventory" },
  { label: "New Invoice", href: "/finance/invoices/new", icon: FileText, permission: "finance" },
  { label: "Scan Bill", href: "/bill-scan", icon: ScanLine, permission: "finance" },
]

const NOTIFICATION_DOT: Record<string, string> = {
  order_confirmed: "bg-emerald-500",
  stage_complete: "bg-blue-500",
  qc_failure: "bg-red-500",
  low_stock: "bg-amber-500",
  task_assigned: "bg-purple-500",
}

function getGreeting() {
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date()))
  if (hour < 12) return "Good morning"
  if (hour < 17) return "Good afternoon"
  return "Good evening"
}

const PERMISSION_FIRST_PAGE: Record<string, string> = {
  production: "/production",
  inventory: "/inventory",
  orders: "/orders",
  hr: "/hr/attendance",
  finance: "/finance",
  tasks: "/tasks",
  notifications: "/notifications",
  settings: "/settings",
  users: "/users",
}

export default async function DashboardPage() {
  const [{ profile }, stats] = await Promise.all([
    getCurrentProfile(),
    getDashboardStats(),
  ])

  // Redirect non-dashboard users to their first permitted page. Mirrors the
  // layout's permission resolution: a per-user `department` override (set via
  // the user's individual page-access grants) takes precedence over the
  // role's default permissions — using the role defaults here regardless
  // sent everyone to the same page (e.g. floor_supervisor → Attendance) even
  // when their actual granted pages were completely different.
  const permissions: string[] = profile?.role === "admin" ? [] : profile?.role
    ? profile.department
      ? profile.department.split(",").map((d: string) => d.trim()).filter(Boolean)
      : await getRolePermissions(profile.role)
    : []
  if (profile?.role && profile.role !== "admin") {
    if (!permissions.includes("dashboard")) {
      const firstPage = permissions.map((p: string) => PERMISSION_FIRST_PAGE[p]).find(Boolean)
      if (firstPage) return redirectTo(firstPage)
    }
  }

  const firstName = profile?.full_name?.split(" ")[0] ?? "there"
  const canViewOrders = profile?.role === "admin" || permissions.includes("orders")
  const canViewProduction = profile?.role === "admin" || permissions.includes("production")
  const canViewInventory = profile?.role === "admin" || permissions.includes("inventory")
  const canViewCash = profile?.role === "admin" || permissions.includes("finance")
  const health = calculateFactoryHealth({
    activeOrders: stats.activeOrdersCount,
    overdueOrders: stats.overdueOrdersCount,
    activeMaterials: stats.activeMaterialsCount,
    lowStockMaterials: stats.lowStockCount,
    productionTargetQty: stats.productionTargetQty,
    productionActualQty: stats.productionActualQty,
    dueInvoiceTotal: stats.dueInvoiceTotal,
    dueInvoicePaid: stats.dueInvoicePaid,
    includeOrders: canViewOrders,
    includeProduction: canViewProduction,
    includeInventory: canViewInventory,
    includeCash: canViewCash,
  })

  return (
    <div className="space-y-7">
      {/* Greeting header */}
      <div className="rounded-2xl border border-orange-300 bg-gradient-to-r from-orange-400 via-orange-200 to-white px-5 py-6 dark:border-orange-700/60 dark:from-orange-900 dark:via-zinc-800 dark:to-card sm:px-7 sm:py-8">
        <p className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-stone-950 dark:text-orange-200">Your workspace</p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{getGreeting()}, {firstName}</h1>
        <p className="mt-2 max-w-2xl text-sm text-stone-800 dark:text-zinc-200 sm:text-base">Here&apos;s what needs attention today.</p>
      </div>

      {(canViewOrders || canViewProduction || canViewInventory || canViewCash) && (
        <section aria-label="Factory health" className="rounded-2xl border bg-card p-5 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Factory health</h2>
              <p className="mt-1 text-sm text-muted-foreground">Orders, production, inventory and collections—based on recorded ERP data.</p>
            </div>
            <p className="text-3xl font-bold tabular-nums text-foreground">{health.score === null ? "—" : `${health.score}%`}</p>
          </div>
          <div
            role="progressbar"
            aria-label="Factory health"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={health.score ?? undefined}
            className="mt-4 h-4 overflow-hidden rounded-full bg-orange-100 dark:bg-secondary"
          >
            <div className="h-full rounded-full bg-brand-orange transition-all" style={{ width: `${health.score ?? 0}%` }} />
          </div>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {canViewOrders && <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2.5" title="Active orders that are not overdue">
              <span className="flex items-center gap-2 text-sm"><ShoppingBag className="h-4 w-4 text-primary" />Orders</span>
              <span className="font-semibold tabular-nums">{health.orderScore === null ? "—" : `${health.orderScore}%`}</span>
            </div>}
            {canViewProduction && <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2.5" title="Actual output divided by targets over the last 30 days">
              <span className="flex items-center gap-2 text-sm"><Factory className="h-4 w-4 text-primary" />Production</span>
              <span className="font-semibold tabular-nums">{health.productionScore === null ? "—" : `${health.productionScore}%`}</span>
            </div>}
            {canViewInventory && <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2.5" title="Active materials above their minimum stock level">
              <span className="flex items-center gap-2 text-sm"><Package className="h-4 w-4 text-primary" />Inventory</span>
              <span className="font-semibold tabular-nums">{health.stockScore === null ? "—" : `${health.stockScore}%`}</span>
            </div>}
            {canViewCash && <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2.5" title="Amount collected on customer invoices due by today; not a bank balance">
              <span className="flex items-center gap-2 text-sm"><IndianRupee className="h-4 w-4 text-primary" />Cash</span>
              <span className="font-semibold tabular-nums">{health.cashScore === null ? "—" : `${health.cashScore}%`}</span>
            </div>}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            {health.measuredCount} of {[canViewOrders, canViewProduction, canViewInventory, canViewCash].filter(Boolean).length} available measures included.
            {" "}Production = actual output vs 30-day targets. Cash = collected share of due customer invoices, not bank balance. “—” means no data.
          </p>
        </section>
      )}

      {/* Only show measured, actionable information; the old score included fixed placeholder values. */}
      {(canViewOrders || canViewInventory) && <section aria-label="Needs attention" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Needs attention</h2>
          <span className="text-xs text-muted-foreground">Current ERP counts</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {canViewOrders && <Link href="/orders" className="flex items-center justify-between rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/30">
            <span className="flex items-center gap-3"><span className="rounded-lg bg-orange-100 p-2 text-primary dark:bg-orange-500/15"><CalendarClock className="h-5 w-5" /></span><span><span className="block text-sm font-semibold">Orders due this week</span><span className="text-xs text-muted-foreground">Review deadlines and progress</span></span></span>
            <span className="text-2xl font-bold tabular-nums">{stats.dueThisWeekCount}</span>
          </Link>}
          {canViewInventory && <Link href="/inventory?filter=low_stock" className="flex items-center justify-between rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-accent/30">
            <span className="flex items-center gap-3"><span className="rounded-lg bg-orange-100 p-2 text-primary dark:bg-orange-500/15"><AlertTriangle className="h-5 w-5" /></span><span><span className="block text-sm font-semibold">Materials running low</span><span className="text-xs text-muted-foreground">Check stock and reorder</span></span></span>
            <span className="text-2xl font-bold tabular-nums">{stats.lowStockCount}</span>
          </Link>}
        </div>
      </section>}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {canViewOrders && <StatCard
          title="Active Orders"
          value={stats.activeOrdersCount}
          description={`${stats.confirmedCount} confirmed, ${stats.inProductionCount} in production`}
          icon={ShoppingBag}
          href="/orders?status=confirmed"
        />}
        {canViewProduction && <StatCard
          title="In Production"
          value={stats.inProductionCount}
          description="Orders actively being manufactured"
          icon={Factory}
          href="/production"
        />}
      </div>

      {/* Quick Actions — only actions this role can actually open. */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Quick actions</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {QUICK_ACTIONS.filter((action) => profile?.role === "admin" || permissions.includes(action.permission)).map((action) => {
          const Icon = action.icon
          return (
            <Button
              key={action.href}
              variant="outline"
              className="h-auto min-h-14 justify-start gap-3 px-4 py-3 text-left"
              asChild
            >
              <Link href={action.href}>
                <div className="shrink-0 rounded-md bg-accent p-1.5">
                  <Icon className="h-4 w-4 text-muted-foreground" />
                </div>
                <span className="font-medium text-sm leading-tight">{action.label}</span>
              </Link>
            </Button>
          )
        })}
      </div>
      </section>

      {/* AI Insights */}
      <AIInsightsPanel />

      {/* Main Grid */}
      <div className="grid gap-6 lg:grid-cols-5">
        {/* Recent Orders */}
        {canViewOrders && <Card className="lg:col-span-3">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-lg">Recent Orders</CardTitle>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/orders">
                View all <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            {stats.recentOrders.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                No orders yet.{" "}
                <Link href="/orders/new" className="text-primary underline-offset-4 hover:underline">
                  Create your first order
                </Link>
              </p>
            ) : (
              <div className="space-y-3">
                {stats.recentOrders.map((order) => (
                  <Link
                    key={order.id}
                    href={`/orders/${order.id}`}
                    className="flex flex-col gap-3 rounded-lg border border-border/50 p-3 transition-colors hover:bg-accent/30 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-sm">{order.order_number}</p>
                        <PriorityIndicator priority={order.priority} />
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {order.product_variant}
                        {order.customer && ` — ${order.customer.name}`}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {order.total_quantity.toLocaleString("en-IN")} pcs · Due{" "}
                        {formatDate(order.deadline)}
                      </p>
                    </div>
                    <div className="self-start sm:self-auto">
                      <StatusBadge status={order.status} />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>}

        {/* Recent Activity (Notifications) */}
        <Card className={canViewOrders ? "lg:col-span-2" : "lg:col-span-5"}>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-lg">Recent Activity</CardTitle>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/notifications">
                All <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            {stats.recentNotifications.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                No activity yet.
              </p>
            ) : (
              <div className="space-y-4">
                {stats.recentNotifications.map((n) => (
                  <div key={n.id} className="flex items-start gap-3">
                    <div
                      className={cn(
                        "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                        NOTIFICATION_DOT[n.type] ?? "bg-primary/60"
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm leading-snug">{n.message}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {formatDateRelative(n.created_at)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
