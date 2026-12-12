"use client"

import { useState, useCallback, useMemo } from "react"
import { useRouter } from "@/lib/portal/navigation"

import {
  updatePurchaseOrderStatus,
  receivePurchaseOrderItem,
} from "@/actions/inventory"
import { formatCurrency, formatDate, friendlyError } from "@/lib/utils"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { StatusBadge } from "@/components/shared/status-badge"
import { POApprovalButtons } from "@/components/inventory/po-approval-buttons"
import { CheckCircle2, Package, Clock, TruckIcon, ClipboardList } from "lucide-react"

interface LinkedOrder {
  id: string
  order_number: string
  product_variant: string
}

interface POReceipt {
  id: string
  order_id: string | null
  quantity: number
  received_at: string
  bill_no: string | null
}

interface POItem {
  id: string
  material_id: string
  quantity_ordered: number
  quantity_received: number
  unit_price: number
  weight_kg?: number | null
  quantity_kg?: number | null
  price_per_kg?: number | null
  ib_plate_price?: number | null
  receipt_completed?: boolean
  material: {
    id: string
    name: string
    sku: string
    unit: string
    diameter_mm: number | null
    thickness_mm: number | null
    circle_type: string | null
  } | null
  receipts?: POReceipt[]
  variance_approvals?: Array<{
    id: string
    requested_quantity: number
    current_received: number
    expected_quantity: number
    bill_no: string
    status: "pending" | "approved" | "rejected"
    created_at: string
  }>
}

interface PurchaseOrderDetailProps {
  po: {
    id: string
    po_number: string
    supplier_name: string
    supplier_contact: string | null
    status: string
    approval_status: string
    approval_notes: string | null
    order_date: string
    expected_date: string | null
    payment_terms?: number
    total_amount: number
    tax_rate: number
    notes: string | null
    items: POItem[]
    linked_orders?: LinkedOrder[]
  }
  isAdmin: boolean
}

function ReceiptProgressBar({ received, ordered }: { received: number; ordered: number }) {
  const pct = ordered > 0 ? Math.min(100, Math.round((received / ordered) * 100)) : 0
  const pending = Math.max(0, ordered - received)
  return (
    <div className="w-full">
      <div className="flex justify-between text-xs mb-1">
        <span className={pct === 100 ? "text-emerald-600 font-medium" : "text-muted-foreground"}>
          {received} received
        </span>
        <span className={pct < 100 ? "text-amber-600 font-medium" : "text-muted-foreground"}>
          {pending} pending
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${pct === 100 ? "bg-emerald-500" : "bg-amber-500"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground mt-0.5 text-right">{pct}% of {ordered}</p>
    </div>
  )
}

export function PurchaseOrderDetail({ po: initialPo, isAdmin }: PurchaseOrderDetailProps) {
  const router = useRouter()
  const [po, setPo] = useState(initialPo)
  const [receivingItemId, setReceivingItemId] = useState<string | null>(null)
  const [closeDialogOpen, setCloseDialogOpen] = useState(false)
  const [receiveQuantities, setReceiveQuantities] = useState<Record<string, string>>(
    () => Object.fromEntries((initialPo.items ?? []).map((item) => [item.id, ""]))
  )
  const [receiveBillNos, setReceiveBillNos] = useState<Record<string, string>>(
    () => Object.fromEntries((initialPo.items ?? []).map((item) => [item.id, ""]))
  )
  const linkedOrders = useMemo(() => po.linked_orders ?? [], [po.linked_orders])
  const [receiveForOrder, setReceiveForOrder] = useState<Record<string, string>>(
    () => Object.fromEntries((initialPo.items ?? []).map((item) => [item.id, linkedOrders.length === 1 ? linkedOrders[0].id : ""]))
  )

  const receiveStatusOpen = po.status === "sent" || po.status === "partial"
  const canReceive = receiveStatusOpen && po.approval_status === "approved"

  const totalOrdered = (po.items ?? []).reduce((s, i) => s + i.quantity_ordered, 0)
  const totalReceived = (po.items ?? []).reduce((s, i) => s + i.quantity_received, 0)
  const totalPending = totalOrdered - totalReceived
  const overallPct = totalOrdered > 0 ? Math.min(100, Math.round((totalReceived / totalOrdered) * 100)) : 0

  const handleStatusChange = useCallback(
    async (status: string) => {
      const result = await updatePurchaseOrderStatus(po.id, status)
      if ("error" in result && result.error) {
        toast.error(friendlyError(result.error))
        return
      }
      toast.success("Status updated")
      setPo((prev) => ({ ...prev, status }))
      router.refresh()
    },
    [po.id, router]
  )

  const handleReceiveItem = useCallback(
    async (itemId: string, item: POItem) => {
      const raw = receiveQuantities[itemId]
      const qty = Number(raw)
      if (!raw || isNaN(qty) || qty <= 0) {
        toast.error("Enter a valid quantity to receive")
        return
      }
      const maxQty = item.quantity_ordered - item.quantity_received
      const isCircle = !!item.material?.circle_type
      if (isCircle && !Number.isInteger(qty)) {
        toast.error("Circle receipts must be entered as whole pieces")
        return
      }
      if (!isCircle && qty > maxQty) {
        toast.error(`Cannot receive more than ${maxQty} (pending quantity)`)
        return
      }
      const billNo = (receiveBillNos[itemId] ?? "").trim()
      if (!billNo) {
        toast.error("Enter the supplier's bill number")
        return
      }
      const orderId = receiveForOrder[itemId] || null

      setReceivingItemId(itemId)
      const result = await receivePurchaseOrderItem(itemId, item.quantity_received + qty, po.id, qty, orderId, billNo)
      if ("error" in result && result.error) {
        toast.error(friendlyError(result.error))
        setReceivingItemId(null)
        return
      }
      if ("approval_required" in result && result.approval_required) {
        toast.success("Quantity differs from the estimate. Approval request sent.")
        setReceiveQuantities((prev) => ({ ...prev, [itemId]: "" }))
        setReceiveBillNos((prev) => ({ ...prev, [itemId]: "" }))
        setReceivingItemId(null)
        router.refresh()
        return
      }

      setPo((prev) => ({
        ...prev,
        items: prev.items.map((i) =>
          i.id === itemId
            ? {
                ...i,
                quantity_received: i.quantity_received + qty,
                receipts: [...(i.receipts ?? []), { id: crypto.randomUUID(), order_id: orderId, quantity: qty, received_at: new Date().toISOString(), bill_no: billNo }],
              }
            : i
        ),
      }))
      setReceiveQuantities((prev) => ({ ...prev, [itemId]: "" }))
      setReceiveBillNos((prev) => ({ ...prev, [itemId]: "" }))
      const orderLabel = linkedOrders.find((o) => o.id === orderId)?.order_number
      const receiptUnit = item.material?.circle_type ? "pieces" : item.material?.unit ?? "units"
      toast.success(`Received ${qty} ${receiptUnit}${orderLabel ? ` for ${orderLabel}` : ""}`)
      setReceivingItemId(null)
      router.refresh()
    },
    [po.id, receiveQuantities, receiveBillNos, receiveForOrder, linkedOrders, router]
  )

  return (
    <div className="grid gap-4 sm:gap-6 lg:grid-cols-3">
      <div className="space-y-4 sm:space-y-6 lg:col-span-2">

        {/* Overall receipt progress */}
        <Card>
          <CardContent className="pt-5 pb-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">Overall Receipt Progress</p>
              <span className="text-xs text-muted-foreground">{overallPct}%</span>
            </div>
            <div className="h-3 w-full rounded-full bg-muted overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${overallPct === 100 ? "bg-emerald-500" : "bg-amber-500"}`}
                style={{ width: `${overallPct}%` }}
              />
            </div>
            <div className="grid grid-cols-3 gap-3 pt-1">
              {[
                { label: "Total Lines", value: po.items?.length ?? 0, icon: Package, color: "" },
                { label: "Received", value: totalReceived, icon: CheckCircle2, color: "text-emerald-600" },
                { label: "Pending", value: totalPending, icon: Clock, color: totalPending > 0 ? "text-amber-600" : "text-muted-foreground" },
              ].map((s) => (
                <div key={s.label} className="text-center rounded-lg border py-3">
                  <p className={`text-xl font-bold tabular-nums ${s.color}`}>{s.value}</p>
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Status actions */}
        {(po.status === "draft" || po.status === "sent" || po.status === "partial") && (
          <div className="flex gap-2">
            {po.status === "draft" && (
              <Button onClick={() => handleStatusChange("sent")}>
                <TruckIcon className="h-4 w-4" />
                Mark as Sent to Supplier
              </Button>
            )}
            {(po.status === "sent" || po.status === "partial") && (
              <Button variant="outline" onClick={() => setCloseDialogOpen(true)}>
                Close PO
              </Button>
            )}
          </div>
        )}

        {/* Close PO dialog — ask draft or cancel */}
        <Dialog open={closeDialogOpen} onOpenChange={setCloseDialogOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Close Purchase Order</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">What would you like to do with this PO?</p>
            <div className="flex flex-col gap-2 pt-1">
              {po.status !== "partial" && (
                <Button
                  variant="outline"
                  onClick={async () => {
                    setCloseDialogOpen(false)
                    await handleStatusChange("draft")
                  }}
                >
                  Save as Draft
                </Button>
              )}
              <Button
                variant="destructive"
                onClick={async () => {
                  setCloseDialogOpen(false)
                  await handleStatusChange("cancelled")
                }}
              >
                Cancel PO
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Line items */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Line Items</h3>
          {(po.items ?? []).map((item) => {
            const pending = item.quantity_ordered - item.quantity_received
            const fullyReceived = Boolean(item.receipt_completed) || pending <= 0
            const isCircle = !!item.material?.circle_type
            const pendingVariance = item.variance_approvals?.find((request) => request.status === "pending")
            const estimatedAmount = item.quantity_kg != null && item.price_per_kg != null
              ? Number(item.quantity_kg) * Number(item.price_per_kg) + item.quantity_ordered * Number(item.ib_plate_price ?? 0)
              : item.quantity_ordered * item.unit_price
            const enteredReceiptQty = Number(receiveQuantities[item.id]) || 0
            const projectedActualPieces = item.quantity_received + enteredReceiptQty
            const projectedActualAmount = projectedActualPieces * item.unit_price
            const amountVariance = projectedActualAmount - estimatedAmount
            return (
              <Card key={item.id} className={fullyReceived ? "border-emerald-200 bg-emerald-50/30 dark:bg-emerald-950/10" : ""}>
                <CardContent className="pt-4 pb-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{item.material?.name ?? "Unknown"}</p>
                      <p className="text-xs text-muted-foreground font-mono">{item.material?.sku} · {formatCurrency(item.unit_price)}/{item.material?.unit ?? "unit"}</p>
                      {item.quantity_kg != null && (
                        <p className="mt-1 text-sm text-muted-foreground">
                          Ordered {Number(item.quantity_kg).toLocaleString("en-IN")} kg · Estimated {item.quantity_ordered.toLocaleString("en-IN")} pieces
                        </p>
                      )}
                      {item.material?.circle_type === "ib" && item.ib_plate_price != null && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          IB plate {formatCurrency(Number(item.ib_plate_price))}/piece · Inventory cost {formatCurrency(item.unit_price)}/piece
                        </p>
                      )}
                    </div>
                    {fullyReceived && (
                      <span className="flex items-center gap-1 text-xs text-emerald-600 font-medium shrink-0">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Complete
                      </span>
                    )}
                  </div>

                  <ReceiptProgressBar received={item.quantity_received} ordered={item.quantity_ordered} />
                  {pendingVariance && (
                    <div className="rounded-lg border border-amber-300 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                      Approval pending: receive {Number(pendingVariance.requested_quantity).toLocaleString("en-IN")} pieces
                      {Number(pendingVariance.current_received) + Number(pendingVariance.requested_quantity) !== Number(pendingVariance.expected_quantity)
                        ? ` (final total ${Number(pendingVariance.current_received) + Number(pendingVariance.requested_quantity)} vs estimated ${Number(pendingVariance.expected_quantity)})`
                        : ""}.
                    </div>
                  )}
                  {isCircle && (item.quantity_received > 0 || enteredReceiptQty > 0) && (
                    <div className="grid gap-3 rounded-xl border border-orange-200 bg-orange-50/70 p-4 text-sm dark:border-orange-500/30 dark:bg-orange-500/10 sm:grid-cols-3">
                      <div>
                        <p className="text-xs text-muted-foreground">Estimated from PO</p>
                        <p className="mt-1 font-semibold tabular-nums">{item.quantity_ordered.toLocaleString("en-IN")} pcs</p>
                        <p className="text-xs text-muted-foreground">{formatCurrency(estimatedAmount)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">{enteredReceiptQty > 0 ? "Actual after this receipt" : "Actual received"}</p>
                        <p className="mt-1 font-semibold tabular-nums">{projectedActualPieces.toLocaleString("en-IN")} pcs</p>
                        <p className="text-xs text-muted-foreground">{formatCurrency(projectedActualAmount)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Difference</p>
                        <p className={`mt-1 font-semibold tabular-nums ${amountVariance === 0 ? "text-muted-foreground" : amountVariance > 0 ? "text-amber-800" : "text-blue-700"}`}>
                          {projectedActualPieces - item.quantity_ordered > 0 ? "+" : ""}{(projectedActualPieces - item.quantity_ordered).toLocaleString("en-IN")} pcs
                        </p>
                        <p className="text-xs text-muted-foreground">{amountVariance > 0 ? "+" : ""}{formatCurrency(amountVariance)}</p>
                      </div>
                    </div>
                  )}
                  {/* Per-order receipt breakdown */}
                  {(item.receipts?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                      <span className="font-medium">Received for:</span>
                      {item.receipts!.map((r) => {
                        const orderLabel = linkedOrders.find((o) => o.id === r.order_id)?.order_number
                        return (
                          <span key={r.id} className="rounded-full bg-muted px-2 py-0.5">
                            {orderLabel ?? "unattributed"}: {r.quantity}
                            {r.bill_no && <span className="ml-1 text-muted-foreground/70">· Bill #{r.bill_no}</span>}
                          </span>
                        )
                      })}
                    </div>
                  )}

                  {canReceive && !fullyReceived && !pendingVariance && (() => {
                    const mat = item.material
                    const isCircleReceipt = !!mat?.circle_type

                    return (
                      <div className="space-y-4 rounded-xl border bg-muted/20 p-4">
                        <h4 className="text-sm font-semibold">Receive {isCircleReceipt ? "actual pieces" : "stock"}</h4>
                        {linkedOrders.length > 0 && (
                          <div className="space-y-1">
                            <Label className="text-xs text-muted-foreground">For order</Label>
                            <Select
                              value={receiveForOrder[item.id] || "none"}
                              onValueChange={(v) =>
                                setReceiveForOrder((prev) => ({ ...prev, [item.id]: v === "none" ? "" : v }))
                              }
                            >
                              <SelectTrigger className="h-9">
                                <SelectValue placeholder="Not order-specific" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">Not order-specific</SelectItem>
                                {linkedOrders.map((o) => (
                                  <SelectItem key={o.id} value={o.id}>
                                    {o.order_number} — {o.product_variant}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                        <div className="space-y-1">
                          <Label className="text-xs text-muted-foreground">Supplier Bill No. *</Label>
                          <Input
                            value={receiveBillNos[item.id] ?? ""}
                            onChange={(e) =>
                              setReceiveBillNos((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            placeholder="e.g. INV-2451"
                            className="h-11"
                          />
                        </div>
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                          <div className="flex-1 space-y-1">
                            <Label>
                              Quantity received today ({isCircleReceipt ? "pieces" : item.material?.unit ?? "units"})
                            </Label>
                            <Input
                              type="number"
                              min={isCircleReceipt ? 1 : 0.01}
                              max={isCircleReceipt ? undefined : pending}
                              step={isCircleReceipt ? "1" : "0.01"}
                              placeholder={isCircleReceipt ? `Estimated remaining ${Math.max(0, pending)} pcs` : `Max ${pending}`}
                              value={receiveQuantities[item.id] ?? ""}
                              onChange={(e) =>
                                setReceiveQuantities((prev) => ({ ...prev, [item.id]: e.target.value }))
                              }
                              className="h-11 text-base"
                            />
                          </div>
                          <Button
                            className="h-11 w-full sm:w-auto"
                            disabled={receivingItemId === item.id}
                            onClick={() => handleReceiveItem(item.id, item)}
                          >
                            {receivingItemId === item.id ? "Saving…" : "Receive"}
                          </Button>
                        </div>
                        {isCircleReceipt && (
                          <p className="text-sm text-muted-foreground">
                            Enter the actual piece count, even if it differs from the estimate. A difference needs approval before stock updates.
                          </p>
                        )}
                      </div>
                    )
                  })()}
                  {receiveStatusOpen && po.approval_status !== "approved" && !fullyReceived && (
                    <p className="rounded-lg border border-amber-300 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                      This PO must be approved before stock can be received.
                    </p>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      </div>

      {/* Sidebar */}
      <div className="space-y-4 sm:space-y-6">
        {linkedOrders.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ClipboardList className="h-4 w-4" />
                Procuring For
              </CardTitle>
              <CardDescription>Customer orders this PO is raised for</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {linkedOrders.map((o) => (
                <div key={o.id} className="rounded-lg border px-3 py-2 text-sm">
                  <p className="font-medium">{o.order_number}</p>
                  <p className="text-xs text-muted-foreground">{o.product_variant}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        )}
        <Card>
          <CardHeader>
            <CardTitle>Order Summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-sm text-muted-foreground">Status</p>
              <div className="mt-1"><StatusBadge status={po.status} /></div>
            </div>
            <div>
              <p className="text-sm text-muted-foreground mb-2">Approval</p>
              <POApprovalButtons poId={po.id} approvalStatus={po.approval_status ?? "pending_approval"} isAdmin={isAdmin} />
              {po.approval_status === "approved" && (
                <span className="text-xs text-emerald-600 font-medium">✓ Approved</span>
              )}
              {po.approval_status === "rejected" && (
                <div>
                  <span className="text-xs text-red-600 font-medium">✕ Rejected</span>
                  {po.approval_notes && <p className="text-xs text-muted-foreground mt-0.5">{po.approval_notes}</p>}
                </div>
              )}
              {po.approval_status === "pending_approval" && (
                <p className="text-xs text-muted-foreground">Awaiting admin approval</p>
              )}
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Order Date</p>
              <p className="font-medium">{formatDate(po.order_date)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Payment Terms</p>
              <p className="font-medium">{po.payment_terms ?? 45} days</p>
            </div>
            {po.expected_date && (
              <div>
                <p className="text-sm text-muted-foreground">Expected Delivery</p>
                <p className="font-medium">{formatDate(po.expected_date)}</p>
              </div>
            )}
            <div>
              <p className="text-sm text-muted-foreground">Total Amount</p>
              <p className="text-2xl font-bold">{formatCurrency(po.total_amount)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Tax %</p>
              <p className="font-medium">{po.tax_rate}%</p>
            </div>
            {po.supplier_contact && (
              <div>
                <p className="text-sm text-muted-foreground">Supplier Contact</p>
                <p className="font-medium">{po.supplier_contact}</p>
              </div>
            )}
            {po.notes && (
              <div>
                <p className="text-sm text-muted-foreground">Notes</p>
                <p className="text-sm whitespace-pre-wrap">{po.notes}</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
