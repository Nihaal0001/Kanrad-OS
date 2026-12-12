"use client"

import { useMemo, useState } from "react"
import { AlertTriangle, CheckCircle2 } from "lucide-react"

import { planBomInventory, type BomStockLine } from "@/lib/bom-inventory"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

function formatQty(quantity: number) {
  return quantity.toLocaleString("en-IN", { maximumFractionDigits: 4 })
}

export function BomStockPlanner({ lines }: { lines: BomStockLine[] }) {
  const [quantityInput, setQuantityInput] = useState("1")
  const quantity = Number(quantityInput)
  const validQuantity = Number.isSafeInteger(quantity) && quantity > 0
  const rows = useMemo(() => planBomInventory(lines, validQuantity ? quantity : 0), [lines, quantity, validQuantity])
  const shortages = rows.filter((row) => row.shortage !== null && row.shortage > 0).length
  const unknownStock = rows.filter((row) => row.current === null).length

  return (
    <Card>
      <CardHeader className="gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <CardTitle className="text-base">Required vs current inventory</CardTitle>
          <CardDescription className="mt-1">Enter how many finished products you plan to make. Requirements include BOM wastage.</CardDescription>
        </div>
        <div className="w-full space-y-1.5 sm:w-40">
          <Label htmlFor="planned-bom-units">Units to produce</Label>
          <Input id="planned-bom-units" type="number" inputMode="numeric" min={1} step={1} value={quantityInput}
            onChange={(event) => setQuantityInput(event.target.value)} className="h-11" aria-invalid={!validQuantity} />
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {!validQuantity && <p role="alert" className="text-sm text-destructive">Enter a whole number greater than zero.</p>}
        {validQuantity && <p className="text-sm font-medium">
          {shortages > 0 ? `${shortages} material${shortages === 1 ? "" : "s"} short` : unknownStock > 0 ? "Stock cannot be confirmed for every material" : "Enough stock for this quantity"}
          {unknownStock > 0 && shortages > 0 ? ` · ${unknownStock} material${unknownStock === 1 ? "" : "s"} without stock data` : ""}
        </p>}
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead>Material</TableHead>
                <TableHead className="text-right">Required</TableHead>
                <TableHead className="text-right">Current stock</TableHead>
                <TableHead className="text-right">Shortage</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="min-w-44"><span className="font-medium">{row.name}</span><span className="block font-mono text-xs text-muted-foreground">{row.sku}</span></TableCell>
                  <TableCell className="text-right tabular-nums">{formatQty(row.required)} {row.unit}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.current === null ? "Unavailable" : `${formatQty(row.current)} ${row.unit}`}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.shortage === null ? "—" : row.shortage > 0
                      ? <span className="inline-flex items-center justify-end gap-1 font-semibold text-amber-800"><AlertTriangle className="h-4 w-4" />{formatQty(row.shortage)} {row.unit}</span>
                      : <span className="inline-flex items-center justify-end gap-1 text-emerald-700"><CheckCircle2 className="h-4 w-4" />None</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-xs text-muted-foreground">Current stock is the quantity recorded in Master Inventory. It is not reserved by this plan.</p>
      </CardContent>
    </Card>
  )
}
