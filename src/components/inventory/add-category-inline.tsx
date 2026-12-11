"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"

import { createCategory } from "@/actions/inventory"
import { useRouter } from "@/lib/portal/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/** Shown under a category dropdown that has no options yet, so the dropdown is never an unexplained empty list. */
export function AddCategoryInline({ onCreated }: { onCreated?: (id: string) => void }) {
  const router = useRouter()
  const [name, setName] = useState("")
  const [pending, start] = useTransition()

  function add() {
    start(async () => {
      const res = await createCategory(name)
      if ("error" in res) { toast.error(res.error); return }
      toast.success(`Category "${res.data.name}" added`)
      setName("")
      onCreated?.(res.data.id)
      router.refresh()
    })
  }

  return (
    <div className="space-y-1.5 rounded-md border border-dashed p-2">
      <p className="text-xs text-muted-foreground">No categories yet. Add the first one:</p>
      <div className="flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Category name" aria-label="New category name" maxLength={60}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (name.trim() && !pending) add() } }} />
        <Button type="button" size="sm" disabled={pending || !name.trim()} onClick={add}>{pending ? "Adding…" : "Add"}</Button>
      </div>
    </div>
  )
}
