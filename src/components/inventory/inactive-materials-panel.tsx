"use client"

import { useState, useTransition } from "react"
import { RotateCcw } from "lucide-react"
import { toast } from "sonner"

import { reactivateMaterial } from "@/actions/inventory"
import { useRouter } from "@/lib/portal/navigation"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

interface Row { id: string; sku: string; name: string; current_stock: number; deactivated_at: string | null; deactivation_reason: string | null }

export function InactiveMaterialsPanel({ rows }: { rows: Row[] }) {
  const router = useRouter()
  const [target, setTarget] = useState<Row | null>(null)
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  if (rows.length === 0) return null

  function submit() {
    if (!target) return
    setError(null)
    start(async () => {
      const res = await reactivateMaterial(target.id, reason)
      if ("error" in res && res.error) { setError(res.error); return }
      toast.success(`${target.name} reactivated`)
      setTarget(null); setReason("")
      router.refresh()
    })
  }

  return (
    <details className="mt-8 rounded-lg border">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Inactive materials ({rows.length})</summary>
      <ul className="divide-y">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
            <div>
              <p className="font-medium">{r.sku} · {r.name}</p>
              <p className="text-xs text-muted-foreground">
                {r.current_stock > 0 ? `${r.current_stock} in stock · ` : ""}{r.deactivation_reason ? `Reason: ${r.deactivation_reason}` : "Deactivated"}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => { setTarget(r); setReason(""); setError(null) }}>
              <RotateCcw className="mr-1 h-4 w-4" /> Reactivate
            </Button>
          </li>
        ))}
      </ul>
      <Dialog open={!!target} onOpenChange={(o) => { if (!o && !pending) setTarget(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reactivate {target?.name}?</DialogTitle>
            <DialogDescription>It will appear again in active lists and pickers.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label htmlFor="reactivate-reason" className="text-sm font-medium">Reason (required)</label>
            <Textarea id="reactivate-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)} disabled={pending}>Cancel</Button>
            <Button onClick={submit} disabled={pending || reason.trim().length < 5}>{pending ? "Reactivating…" : "Reactivate"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </details>
  )
}
