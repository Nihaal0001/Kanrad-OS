"use client"

import { useState } from "react"
import { useRouter } from "@/lib/portal/navigation"
import { Loader2, Plus } from "lucide-react"

import { toast } from "sonner"
import { runSave } from "@/lib/save-feedback"
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes"
import { createExpenseCategory } from "@/actions/expenses"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"

interface ExpenseCategoryDialogProps {
  onCreated?: (id: string, name: string) => void
}

export function ExpenseCategoryDialog({ onCreated }: ExpenseCategoryDialogProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [loading, setLoading] = useState(false)
  const { markSaved, confirmClose } = useUnsavedChanges(open && !!name.trim(), loading)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return

    const result = await runSave(() => createExpenseCategory({ name: name.trim() }), setLoading, message => toast.error(message))
    if (!result) return

    if (result.error) {
      toast.error(result.error)
      return
    }

    toast.success("Category added")
    markSaved()
    if (result.data && onCreated) {
      onCreated(result.data.id, result.data.name)
    }
    setName("")
    setOpen(false)
    router.refresh()
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (next || confirmClose()) setOpen(next) }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" type="button">
          <Plus className="h-4 w-4" />
          Add Category
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>New Expense Category</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label htmlFor="cat-name">Category Name *</Label>
            <Input
              id="cat-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Office Supplies"
              autoFocus
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading || !name.trim()}>
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              Add
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
