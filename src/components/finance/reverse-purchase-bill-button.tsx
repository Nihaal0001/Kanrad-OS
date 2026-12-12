"use client"

import { useState, useTransition } from "react"
import { Undo2, TriangleAlert } from "lucide-react"
import { toast } from "sonner"

import { reversePurchaseInvoice } from "@/actions/purchase-invoices"
import { useRouter } from "@/lib/portal/navigation"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"

interface Props {
  billId: string
  billNumber: string
  /** Stock the linked purchase order received; reversing the bill does NOT remove it */
  receivedQuantity: number
  receiptCount: number
}

export function ReversePurchaseBillButton({ billId, billNumber, receivedQuantity, receiptCount }: Props) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const tooShort = reason.trim().length < 5

  function submit() {
    setError(null)
    start(async () => {
      const res = await reversePurchaseInvoice(billId, reason)
      if ("error" in res && res.error) { setError(res.error); toast.error(res.error); return }
      toast.success(`Purchase bill ${billNumber} reversed`)
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!pending) setOpen(o) }}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive">
          <Undo2 className="mr-1 h-4 w-4" /> Reverse bill
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reverse purchase bill {billNumber}?</DialogTitle>
          <DialogDescription>
            The bill and its number are kept for the audit trail, but it stops counting as money owed to the supplier and its accounting entry is reversed.
            This cannot be undone. A bill with payments needs those payments reversed first.
          </DialogDescription>
        </DialogHeader>
        {receiptCount > 0 && (
          <div role="alert" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Stock was received against this bill&apos;s purchase order ({receivedQuantity} units in {receiptCount} receipt{receiptCount === 1 ? "" : "s"}).
              Reversing the bill does <strong>not</strong> remove that stock. If the goods were returned or never arrived, correct the stock separately.
            </p>
          </div>
        )}
        <div className="space-y-1.5">
          <label htmlFor="reverse-bill-reason" className="text-sm font-medium">Reason (required)</label>
          <Textarea id="reverse-bill-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="e.g. supplier billed us twice" />
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Keep bill</Button>
          <Button variant="destructive" onClick={submit} disabled={pending || tooShort}>{pending ? "Reversing…" : "Reverse bill"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
