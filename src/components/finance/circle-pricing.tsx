"use client"

import { useId } from "react"
import { RefreshCw } from "lucide-react"
import { toast } from "sonner"

import { CIRCLE_WEIGHT_FACTOR } from "@/lib/circle-calc"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useCircleCosting } from "./circle-costing-context"

/** Apply a kg rate to the current costing without repricing inventory. */
export function CirclePricing() {
  const inputId = useId()
  const { draft: aluPrice, setDraft: setAluPrice, rate, applyRate, clearRate } = useCircleCosting()
  const aluPriceNum = Number(aluPrice)
  const validPrice = Number.isFinite(aluPriceNum) && aluPriceNum > 0

  function apply() {
    if (!validPrice) {
      toast.error("Enter a valid aluminium price per kg first")
      return
    }
    applyRate(aluPriceNum)
    toast.success("Circle rate applied to this costing")
  }

  return (
    <div className="rounded-lg border bg-muted/30 px-4 py-3">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
        Aluminium Circle Price
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[180px] max-w-xs space-y-1">
          <label htmlFor={inputId} className="text-xs text-muted-foreground">Price per kg (₹)</label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
            <Input id={inputId} type="number" min={0} step="0.01" placeholder="e.g. 388"
              value={aluPrice} onChange={event => setAluPrice(event.target.value)} className="pl-6" />
          </div>
        </div>
        <div className="text-xs text-muted-foreground space-y-0.5 pb-1">
          <p className="font-medium">Formula: dia × dia × thickness × 0.000002127 × price</p>
          {validPrice && <p className="text-foreground">
            e.g. 263×2.9mm → 263²×2.9×0.000002127×{aluPriceNum} = <span className="font-semibold">
              ₹{(263 * 263 * 2.9 * CIRCLE_WEIGHT_FACTOR * aluPriceNum).toFixed(2)}/pc
            </span>
          </p>}
          <p className="text-muted-foreground/70">Uses circle weight and BOM quantity, including wastage, for the selected batch.</p>
          {rate != null && <p>Applied: ₹{rate.toLocaleString("en-IN")}/kg · costing only; inventory prices stay unchanged.</p>}
        </div>
        <Button type="button" size="sm" disabled={!validPrice} onClick={apply} className="shrink-0">
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
          Apply to All Circles
        </Button>
        {rate != null && <Button type="button" size="sm" variant="outline" onClick={clearRate}>Use saved prices</Button>}
      </div>
    </div>
  )
}
