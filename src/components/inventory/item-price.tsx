"use client"

import { useState, useTransition } from "react"
import { Pencil } from "lucide-react"
import { toast } from "sonner"
import { updateMaterialItemPrice } from "@/actions/inventory"
import { useRouter } from "@/lib/portal/navigation"
import { formatCurrency } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export function ItemPrice({ id, price, canEdit = false }: { id: string; price: number | null; canEdit?: boolean }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(price == null ? "" : String(price))
  const [pending, startTransition] = useTransition()

  function save() {
    const parsed = value.trim() === "" ? null : Number(value)
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0)) {
      toast.error("Enter a valid non-negative price")
      return
    }
    startTransition(async () => {
      const result = await updateMaterialItemPrice(id, parsed)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      setEditing(false)
      toast.success("Item price saved")
      router.refresh()
    })
  }

  if (editing) return (
    <div className="flex items-center gap-1">
      <Input aria-label="Item price" type="number" min={0} step="0.01" className="h-8 w-24" value={value} onChange={(event) => setValue(event.target.value)} />
      <Button type="button" size="sm" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save"}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => { setValue(price == null ? "" : String(price)); setEditing(false) }}>Cancel</Button>
    </div>
  )

  return (
    <span className="inline-flex items-center gap-1">
      <span>{price == null ? "—" : formatCurrency(price)}</span>
      {canEdit && <button type="button" aria-label="Edit item price" className="rounded p-1 text-muted-foreground hover:text-foreground" onClick={() => { setValue(price == null ? "" : String(price)); setEditing(true) }}><Pencil className="h-3.5 w-3.5" /></button>}
    </span>
  )
}
