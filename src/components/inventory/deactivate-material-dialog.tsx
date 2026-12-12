"use client"

import { useEffect, useState, useTransition } from "react"
import { TriangleAlert, Ban } from "lucide-react"
import { toast } from "sonner"

import { deactivateMaterial, getMaterialDeactivationCheck, type MaterialDeactivationCheck } from "@/actions/inventory"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { formatCurrency } from "@/lib/utils"

interface Props {
  material: { id: string; name: string } | null
  onClose: () => void
  onDone: () => void
}

/** Deactivate flow: shows what blocks it (open POs, active BOMs), warns about stock on hand, and requires a reason. */
export function DeactivateMaterialDialog({ material, onClose, onDone }: Props) {
  const [check, setCheck] = useState<MaterialDeactivationCheck | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const id = material?.id

  useEffect(() => {
    setCheck(null); setLoadError(null); setReason(""); setError(null)
    if (!id) return
    let cancelled = false
    getMaterialDeactivationCheck(id).then((res) => {
      if (cancelled) return
      if (res.error || !res.data) setLoadError(res.error ?? "Could not check this material.")
      else setCheck(res.data)
    })
    return () => { cancelled = true }
  }, [id])

  const blocked = !!check && (check.openPos.length > 0 || check.activeBoms.length > 0)
  const ready = !!check && !blocked && reason.trim().length >= 5

  function submit() {
    if (!material) return
    setError(null)
    start(async () => {
      const res = await deactivateMaterial(material.id, reason)
      if ("error" in res && res.error) { setError(res.error); return }
      toast.success("Material deactivated")
      onDone()
    })
  }

  return (
    <Dialog open={!!material} onOpenChange={(o) => { if (!o && !pending) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Deactivate {material?.name}?</DialogTitle>
          <DialogDescription>It is hidden from active lists and pickers. Nothing is deleted; it can be reactivated later.</DialogDescription>
        </DialogHeader>

        {!check && !loadError && <p className="text-sm text-muted-foreground">Checking where this material is used…</p>}
        {loadError && <p className="text-sm text-destructive" role="alert">{loadError}</p>}

        {check && check.openPos.length > 0 && (
          <div role="alert" className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
            <Ban className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <p>Cannot deactivate: used on open purchase order{check.openPos.length === 1 ? "" : "s"} <strong>{check.openPos.join(", ")}</strong>. Receive or cancel {check.openPos.length === 1 ? "it" : "them"} first.</p>
          </div>
        )}
        {check && check.activeBoms.length > 0 && (
          <div role="alert" className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
            <Ban className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
            <div>
              <p>Cannot deactivate: used in active BOM{check.activeBoms.length === 1 ? "" : "s"}. Change {check.activeBoms.length === 1 ? "this BOM" : "these BOMs"} first:</p>
              <ul className="mt-1 list-disc pl-5">{check.activeBoms.map((b) => <li key={b}>{b}</li>)}</ul>
            </div>
          </div>
        )}
        {check && check.stockOnHand > 0 && (
          <div role="status" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{check.stockOnHand} in stock (about {formatCurrency(check.stockValue)}). The stock stays in your records as inactive stock.</p>
          </div>
        )}

        {check && !blocked && (
          <div className="space-y-1.5">
            <label htmlFor="deactivate-reason" className="text-sm font-medium">Reason (required)</label>
            <Textarea id="deactivate-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="e.g. supplier discontinued this item" />
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>{blocked ? "Close" : "Cancel"}</Button>
          {!blocked && <Button variant="destructive" onClick={submit} disabled={!ready || pending}>{pending ? "Deactivating…" : "Deactivate"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
