"use client"

import { useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { saveFgOpening } from "@/actions/fg-opening"
import { fgOpeningSchema, parseFgOpeningRows } from "@/lib/validators/fg-opening"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { todayIST } from "@/lib/utils"

export function FgOpeningDialog({ section }: { section: string }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState("")
  const [date, setDate] = useState(todayIST)
  const [source, setSource] = useState("")
  const [reviewed, setReviewed] = useState(false)
  const [error, setError] = useState("")
  // Keep the same id after a network failure: the server may have committed.
  const request = useRef<{ id: string; fingerprint: string } | null>(null)
  const inFlight = useRef(false)
  const preview = useMemo(() => {
    try { return { rows: parseFgOpeningRows(text), error: "" } }
    catch (e) { return { rows: [], error: e instanceof Error ? e.message : "Invalid rows" } }
  }, [text])

  function changed() { setReviewed(false); setError("") }

  async function save() {
    if (inFlight.current || !reviewed) return
    const fingerprint = JSON.stringify({ date, source, text })
    if (!request.current || request.current.fingerprint !== fingerprint) request.current = { id: crypto.randomUUID(), fingerprint }
    const parsed = fgOpeningSchema.safeParse({ request_id: request.current.id, entry_date: date, source, rows: preview.rows })
    if (!parsed.success) { setError(parsed.error.issues[0].message); return }
    inFlight.current = true
    setBusy(true); setError("")
    try {
      const result = await saveFgOpening(parsed.data)
      if (result.error) { setError(result.error); return }
      toast.success(`${result.count} opening balances saved in ${section}`)
      setOpen(false); setText(""); setSource(""); setReviewed(false); request.current = null
    } catch {
      setError("Could not confirm the save. Keep this form unchanged and retry: the same request will not add stock twice.")
    } finally { inFlight.current = false; setBusy(false) }
  }

  return <>
    <Button onClick={() => setOpen(true)}>FG Opening Stock</Button>
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>FG Opening Stock — {section}</DialogTitle>
          <DialogDescription>One opening balance per SKU, saved in warehouse inventory with an audit trail. Existing warehouse stock is never overwritten. No production, raw-material or finance entries are created.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="fg-opening-date">Opening balance date</Label><Input id="fg-opening-date" type="date" value={date} onChange={e => { setDate(e.target.value); changed() }} /></div>
          <div className="space-y-2"><Label htmlFor="fg-opening-source">Source reference</Label><Input id="fg-opening-source" maxLength={500} value={source} onChange={e => { setSource(e.target.value); changed() }} placeholder="Stock register / physical count reference" /></div>
          <div className="space-y-2"><Label htmlFor="fg-opening-rows">Opening balances (tab-separated)</Label>
            <p className="text-sm text-muted-foreground">Paste four columns without a header: SKU, product name, brand, quantity. Use existing FG/BOM SKUs and exact product names where available. Use 0 for zero stock; do not enter carton counts as pieces.</p>
            <Textarea id="fg-opening-rows" rows={7} value={text} onChange={e => { setText(e.target.value); changed() }} placeholder={"SKU\tProduct name\tBrand\tQuantity"} />
          </div>
          {preview.error && <p role="alert" className="text-sm text-destructive">{preview.error}</p>}
          {preview.rows.length > 0 && <div className="space-y-2">
            <p className="text-sm">{preview.rows.length} entries · Total {preview.rows.reduce((sum, row) => sum + row.quantity, 0).toLocaleString("en-IN", { maximumFractionDigits: 3 })} pcs</p>
            <div className="max-h-60 overflow-auto rounded-md border"><table className="w-full text-sm"><thead><tr><th className="p-2 text-left">SKU</th><th className="p-2 text-left">Product</th><th className="p-2 text-left">Brand</th><th className="p-2 text-right">Opening pcs</th></tr></thead><tbody>{preview.rows.map((row, i) => <tr key={i} className="border-t"><td className="p-2">{row.sku}</td><td className="p-2">{row.item_name}</td><td className="p-2">{row.brand}</td><td className="p-2 text-right">{row.quantity}</td></tr>)}</tbody></table></div>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />I checked these SKUs and quantities. Save only in {section}.</label>
          </div>}
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button><Button disabled={busy || !reviewed || !!preview.error || !preview.rows.length} onClick={save}>{busy ? "Saving…" : `Save opening balances in ${section}`}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </>
}
