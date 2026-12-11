"use client"

import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"

export const GST_RATE_OPTIONS = [
  { value: 18, label: "18% GST" },
  { value: 12, label: "12% GST" },
  { value: 5, label: "5% GST" },
  { value: 28, label: "28% GST" },
  { value: 0, label: "0% — exempt / no GST" },
]

/** Makes the GST treatment of an order visible, so an invoice never gains GST the user did not see. */
export function GstRateField({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const known = GST_RATE_OPTIONS.some((o) => o.value === value)
  return (
    <div className="space-y-1.5">
      <Label htmlFor="gst_rate">GST on this order</Label>
      <NativeSelect
        id="gst_rate"
                value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {!known && <option value={value}>{value}% GST</option>}
        {GST_RATE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </NativeSelect>
      <p className="text-xs text-muted-foreground">
        Item prices are before GST. The invoice adds {value}% on top{value === 0 ? " (none — exempt)" : ""} and keeps this rate even if it changes later.
      </p>
    </div>
  )
}
