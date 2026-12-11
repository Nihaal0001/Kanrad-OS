"use client"

import { useState, useTransition } from "react"
import { usePortalHref } from "@/components/portal/portal-context"
import { useRouter } from "@/lib/portal/navigation"

import { toast } from "sonner"
import { updateOrderStatus, deleteOrder, duplicateOrder, reverseOrderDispatch } from "@/actions/orders"
import { ReasonDialog } from "@/components/shared/reason-dialog"
import type { OrderDetail } from "@/lib/supabase/types"

import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import { Copy, FileDown, Printer, Trash2, Calculator } from "lucide-react"
import Link from "@/components/portal/link"

const statusTransitions: Record<string, { label: string; status: string }[]> = {
  draft: [{ label: "Confirm Order", status: "confirmed" }],
  confirmed: [{ label: "Start Production", status: "in_production" }],
  in_production: [{ label: "Mark Complete", status: "completed" }],
  completed: [{ label: "Mark Dispatched", status: "dispatched" }],
  dispatched: [],
  cancelled: [],
}

interface OrderActionsProps {
  order: OrderDetail
  /** Whether costing (order_costings row) has been done for this order — required before it can leave draft. */
  hasCosting: boolean
  canReverseDispatch?: boolean
}

export function OrderActions({ order, hasCosting, canReverseDispatch = false }: OrderActionsProps) {
  const portalHref = usePortalHref()
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const transitions = statusTransitions[order.status] ?? []

  function handleStatusChange(status: string) {
    setError(null)
    startTransition(async () => {
      const result = await updateOrderStatus(order.id, status)
      if (result && "error" in result && result.error) {
        setError(result.error)
        toast.error(result.error)
      } else {
        toast.success("Order status updated")
        router.refresh()
      }
    })
  }

  function handleDuplicate() {
    startTransition(async () => {
      const result = await duplicateOrder(order.id)
      if (result && "error" in result && result.error) {
        toast.error(result.error)
      } else if (result && "data" in result && result.data) {
        toast.success("Order duplicated")
        router.push(`/orders/${result.data.id}`)
      }
    })
  }

  function handleDelete() {
    setError(null)
    startTransition(async () => {
      const result = await deleteOrder(order.id)
      if (result && "error" in result && result.error) {
        setDeleteOpen(false)
        setError(result.error)
        toast.error(result.error)
      } else {
        toast.success("Order deleted")
        router.push("/orders")
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Quick Actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <p className="text-sm text-destructive">{error}</p>
        )}

        {/* Always reachable — not just during the draft → confirmed step —
            since production logging requires costing regardless of what
            status the order is already at. */}
        <Button key="costing" className="w-full" variant={hasCosting ? "outline" : "default"} asChild>
          <Link href={`/finance/costing/${order.id}`}>
            <Calculator className="mr-2 h-4 w-4" />
            {hasCosting ? "Edit Costing" : "Do Costing First"}
          </Link>
        </Button>

        {transitions.map((t) => {
          const needsCosting = t.status === "confirmed" && !hasCosting
          return (
            <div key={t.status} className="space-y-1">
              <Button
                className="w-full"
                disabled={isPending || needsCosting}
                onClick={() => handleStatusChange(t.status)}
              >
                {t.label}
              </Button>
              {needsCosting && (
                <p className="text-xs text-muted-foreground" role="note">
                  Costing is required before this order can be confirmed. Use &quot;Do Costing First&quot; above.
                </p>
              )}
            </div>
          )
        })}

        {order.status === "dispatched" && canReverseDispatch && (
          <ReasonDialog
            triggerLabel="Reverse dispatch"
            title="Reverse this dispatch?"
            description="Stock that left with this dispatch goes back to the same warehouse rows, the original dispatch records stay for the audit trail, and the order returns to Completed so it can be cancelled or re-dispatched. Blocked while an invoice or shipment depends on it (the message names it)."
            confirmLabel="Reverse dispatch"
            onConfirm={async (reason) => {
              const res = await reverseOrderDispatch(order.id, reason)
              if (!("success" in res)) return { error: res.error ?? "Could not reverse the dispatch" }
              const moved = "movements" in res ? (res.movements ?? 0) : 0
              toast.success(moved > 0 ? `Dispatch reversed — ${"quantity" in res ? res.quantity : 0} restored to stock` : "Dispatch reversed — no stock had moved")
              router.refresh()
              return {}
            }}
          />
        )}
        {order.status === "dispatched" && !canReverseDispatch && (
          <p className="text-xs text-muted-foreground">A dispatched order can only be cancelled after an administrator reverses the dispatch.</p>
        )}

        {order.status !== "cancelled" && order.status !== "dispatched" && (
          <Button
            variant="outline"
            className="w-full"
            disabled={isPending}
            onClick={() => handleStatusChange("cancelled")}
          >
            Cancel Order
          </Button>
        )}

        <Button
          variant="outline"
          className="w-full"
          disabled={isPending}
          onClick={handleDuplicate}
        >
          <Copy className="mr-2 h-4 w-4" />
          Duplicate Order
        </Button>

        {(order.status === "dispatched" || order.status === "completed") && (
          <>
            <a href={portalHref(`/api/challan/${order.id}/pdf`)} target="_blank" rel="noreferrer">
              <Button variant="outline" className="w-full">
                <FileDown className="mr-2 h-4 w-4" />
                Download Challan
              </Button>
            </a>
            <a href={portalHref(`/api/packing-slip/${order.id}/pdf`)} target="_blank" rel="noreferrer">
              <Button variant="outline" className="w-full">
                <Printer className="mr-2 h-4 w-4" />
                Print Packing Slip
              </Button>
            </a>
          </>
        )}

        {(order.status === "draft" || order.status === "cancelled") && (
        <>
          <Button
            variant="destructive"
            className="w-full"
            disabled={isPending}
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Delete Order
          </Button>
          <ConfirmDialog
            open={deleteOpen}
            onOpenChange={setDeleteOpen}
            title="Delete Order"
            description={`Are you sure you want to delete order ${order.order_number}? This action cannot be undone.`}
            confirmLabel="Delete"
            onConfirm={handleDelete}
            loading={isPending}
          />
        </>
        )}
      </CardContent>
    </Card>
  )
}
