"use client"

import { useState, useTransition } from "react"
import { Undo2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"

interface ReasonDialogProps {
  triggerLabel: string
  title: string
  description: string
  confirmLabel: string
  /** Return { error } to keep the dialog open and show the message, or {} when done. */
  onConfirm: (reason: string) => Promise<{ error?: string }>
}

/** Destructive, auditable action that cannot proceed without a written reason. */
export function ReasonDialog({ triggerLabel, title, description, confirmLabel, onConfirm }: ReasonDialogProps) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function submit() {
    setError(null)
    start(async () => {
      const res = await onConfirm(reason)
      if (res.error) { setError(res.error); return }
      setOpen(false); setReason("")
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!pending) setOpen(o) }}>
      <DialogTrigger asChild>
        <Button variant="outline" className="w-full text-destructive hover:text-destructive"><Undo2 className="mr-2 h-4 w-4" />{triggerLabel}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        <div className="space-y-1.5">
          <label htmlFor="reason-text" className="text-sm font-medium">Reason (required)</label>
          <Textarea id="reason-text" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
          <Button variant="destructive" onClick={submit} disabled={pending || reason.trim().length < 5}>{pending ? "Working…" : confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
