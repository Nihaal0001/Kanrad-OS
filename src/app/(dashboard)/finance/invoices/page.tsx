import Link from "@/components/portal/link"
import { Plus, FileText } from "lucide-react"

import { getInvoices } from "@/actions/finance"
import { createClient } from "@/lib/supabase/server"
import { PageHeader } from "@/components/shared/page-header"
import { EmptyState } from "@/components/shared/empty-state"
import { InvoiceActions } from "@/components/finance/invoice-actions"
import { InvoiceExportButton } from "@/components/finance/invoice-export-button"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { cn } from "@/lib/utils"

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-muted text-muted-foreground",
  sent: "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-200",
  paid: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-200",
  partially_paid: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-200",
  cancelled: "bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-200",
}

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  sent: "Sent",
  paid: "Paid",
  partially_paid: "Partially Paid",
  cancelled: "Cancelled",
}

function formatCurrency(n: number) {
  return n.toLocaleString("en-IN", { minimumFractionDigits: 2 })
}

export default async function InvoicesPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { data: profile } = user
    ? await supabase.from("profiles").select("role").eq("auth_id", user.id).maybeSingle()
    : { data: null }
  const canDeletePaid = profile?.role === "admin"

  const invoices = await getInvoices()

  return (
    <>
      <PageHeader title="Invoices" description="Generate and manage client invoices">
        <InvoiceExportButton />
        <Button asChild>
          <Link href="/finance/invoices/new">
            <Plus className="h-4 w-4" />
            New Invoice
          </Link>
        </Button>
      </PageHeader>

      {invoices.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No invoices yet"
          description="Create an invoice from a completed order"
          action={{ label: "New Invoice", href: "/finance/invoices/new" }}
        />
      ) : (
        <div className="space-y-2">
          <div className="hidden grid-cols-[1.5fr_1fr_1fr_1fr_120px_40px] gap-4 px-4 text-xs font-medium text-muted-foreground uppercase tracking-wide sm:grid">
            <span>Invoice</span>
            <span>Issued</span>
            <span>Due</span>
            <span>Amount</span>
            <span>Status</span>
            <span />
          </div>

          {invoices.map((inv) => {
            const outstanding = inv.total_amount - inv.amount_paid
            return (
              <Card key={inv.id} className="transition-colors hover:bg-accent/30">
                <CardContent className="grid grid-cols-[1.5fr_1fr_1fr_1fr_120px_40px] items-center gap-4 p-4">
                  <Link href={`/finance/invoices/${inv.id}`} className="min-w-0">
                    <p className="font-medium text-sm">{inv.invoice_number}</p>
                    <p className="text-xs text-muted-foreground truncate">{inv.customer_name}</p>
                  </Link>
                  <p className="text-sm text-muted-foreground">{inv.issue_date}</p>
                  <p className="text-sm text-muted-foreground">{inv.due_date ?? "—"}</p>
                  <div>
                    <p className="text-sm font-medium">₹{formatCurrency(inv.total_amount)}</p>
                    {outstanding > 0 && inv.status !== "cancelled" && (
                      <p className="text-xs text-muted-foreground">
                        Due: ₹{formatCurrency(outstanding)}
                      </p>
                    )}
                  </div>
                  <Badge className={cn("w-fit text-xs font-medium", STATUS_STYLES[inv.status])}>
                    {STATUS_LABELS[inv.status] ?? inv.status}
                  </Badge>
                  <InvoiceActions invoiceId={inv.id} status={inv.status} canDeletePaid={canDeletePaid} />
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </>
  )
}
