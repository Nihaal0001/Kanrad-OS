"use client"

import { useState, useTransition } from "react"
import { Undo2 } from "lucide-react"
import { toast } from "sonner"

import { reverseInvoice } from "@/actions/finance"
import { useRouter } from "@/lib/portal/navigation"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"

export function ReverseInvoiceButton({ invoiceId, invoiceNumber }: { invoiceId: string; invoiceNumber: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const tooShort = reason.trim().length < 5

  function submit() {
    setError(null)
    start(async () => {
      const res = await reverseInvoice(invoiceId, reason)
      if ("error" in res && res.error) { setError(res.error); toast.error(res.error); return }
      toast.success(`Invoice ${invoiceNumber} reversed`)
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!pending) setOpen(o) }}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive">
          <Undo2 className="mr-1 h-4 w-4" /> Reverse invoice
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reverse invoice {invoiceNumber}?</DialogTitle>
          <DialogDescription>
            The invoice and its number are kept for the audit trail but it stops counting as revenue or as money owed.
            This cannot be undone. An invoice with payments needs those payments reversed first.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <label htmlFor="reverse-reason" className="text-sm font-medium">Reason (required)</label>
          <Textarea id="reverse-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="e.g. billed to the wrong customer" />
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Keep invoice</Button>
          <Button variant="destructive" onClick={submit} disabled={pending || tooShort}>{pending ? "Reversing…" : "Reverse invoice"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
