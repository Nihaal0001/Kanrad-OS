"use client"

import { useState, useTransition } from "react"
import { Wand2 } from "lucide-react"
import { toast } from "sonner"

import { generatePayrollForMonth, previewPayroll } from "@/actions/hr"
import { useRouter } from "@/lib/portal/navigation"
import { formatCurrency, todayIST } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { NativeSelect } from "@/components/ui/native-select"

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

type Preview = Awaited<ReturnType<typeof previewPayroll>>

function previousMonth() {
  const [y, m] = todayIST().split("-").map(Number)
  return m === 1 ? { year: y - 1, month: 12 } : { year: y, month: m - 1 }
}

export function GeneratePayrollButton() {
  const router = useRouter()
  const prev = previousMonth()
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(prev.year)
  const [month, setMonth] = useState(prev.month)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [pending, start] = useTransition()
  const thisYear = Number(todayIST().slice(0, 4))

  function reset() { setPreview(null) }
  function load() { start(async () => setPreview(await previewPayroll(year, month))) }
  function confirm() {
    start(async () => {
      const res = await generatePayrollForMonth(year, month)
      if ("error" in res) { toast.error(res.error); return }
      toast.success(res.count === 0 ? "Nothing new to generate" : `Generated ${res.count} draft payroll record${res.count === 1 ? "" : "s"} for ${MONTHS[month - 1]} ${year}`)
      setOpen(false); reset(); router.refresh()
    })
  }

  const ok = preview && !("error" in preview) ? preview : null
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!pending) { setOpen(o); if (!o) reset() } }}>
      <DialogTrigger asChild><Button><Wand2 className="h-4 w-4" />Generate Payroll</Button></DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Generate payroll</DialogTitle>
          <DialogDescription>Pick the month, review who is included, then confirm. Nothing is saved until you confirm; anyone who already has a record for the month is skipped.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <NativeSelect aria-label="Month" className="w-auto" value={month} onChange={(e) => { setMonth(Number(e.target.value)); reset() }}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </NativeSelect>
          <NativeSelect aria-label="Year" className="w-auto" value={year} onChange={(e) => { setYear(Number(e.target.value)); reset() }}>
            {[thisYear - 1, thisYear].map((y) => <option key={y} value={y}>{y}</option>)}
          </NativeSelect>
          <Button variant="outline" onClick={load} disabled={pending}>{pending && !preview ? "Loading…" : "Preview"}</Button>
        </div>
        {preview && "error" in preview && <p className="text-sm text-destructive" role="alert">{preview.error}</p>}
        {ok && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              {ok.period} · {ok.count} to generate{ok.alreadyGenerated ? ` · ${ok.alreadyGenerated} already generated (skipped)` : ""}
            </p>
            {ok.preview && ok.preview.length > 0 && (
              <div className="max-h-64 overflow-auto rounded-md border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 text-left"><tr><th className="p-2">Worker</th><th className="p-2">Days</th><th className="p-2">OT h</th><th className="p-2">Deductions</th><th className="p-2">Bonus</th><th className="p-2 text-right">Est. net</th></tr></thead>
                  <tbody>{ok.preview.map((r) => (
                    <tr key={r.worker_id} className="border-t"><td className="p-2">{r.name}</td><td className="p-2">{r.days_present}/{r.working_days}</td><td className="p-2">{r.overtime_hours}</td><td className="p-2">{formatCurrency(r.deductions)}</td><td className="p-2">{formatCurrency(r.bonus)}</td><td className="p-2 text-right">{formatCurrency(r.est_net)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {ok.count === 0 && <p className="text-sm">No new payroll to generate for this month.</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
          <Button onClick={confirm} disabled={pending || !ok || ok.count === 0}>{pending && ok ? "Generating…" : `Confirm and generate${ok ? ` (${ok.count})` : ""}`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
