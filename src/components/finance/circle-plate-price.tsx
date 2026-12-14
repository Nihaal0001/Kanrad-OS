"use client"

import { useId } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCircleCosting } from "./circle-costing-context"

export function CirclePlatePrice({ materialId, defaultPrice, name }: {
  materialId: string; defaultPrice?: number | null; name: string
}) {
  const id = useId()
  const { platePrices, setPlatePrice } = useCircleCosting()
  const price = materialId in platePrices ? platePrices[materialId] : defaultPrice
  return <div className="mt-2 max-w-48 space-y-1">
    <Label htmlFor={id} className="text-xs">IB plate / piece (₹)</Label>
    <Input id={id} aria-label={`IB plate price for ${name}`} type="number" min={0} step="0.01"
      value={price ?? ""} placeholder="Enter plate price" className="h-8"
      onChange={event => setPlatePrice(materialId, event.target.value === "" ? null : Number(event.target.value))} />
  </div>
}
