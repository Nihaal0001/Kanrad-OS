"use client"

import { useState, useMemo, useCallback } from "react"
import Link from "@/components/portal/link"
import { useRouter } from "@/lib/portal/navigation"
import { MoreHorizontal, Search, Eye, Pencil, Trash2, AlertTriangle, ArrowUp, ArrowDown, ArrowUpDown } from "lucide-react"

import type { MaterialWithCategory } from "@/lib/supabase/types"
import { cn, friendlyError, formatCurrency } from "@/lib/utils"
import { stockValue } from "@/lib/costing"
import { calculateCircleWeight, kgToPieces } from "@/lib/circle-calc"
import { circleWeightFor, isCircleMaterial } from "@/lib/costing"
import { deleteMaterial } from "@/actions/inventory"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ConfirmDialog } from "@/components/shared/confirm-dialog"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { StockLevelBar } from "@/components/inventory/stock-level-bar"

interface MaterialsTableProps {
  materials: MaterialWithCategory[]
  categories: Array<{ id: string; name: string }>
  initialShowLowStock?: boolean
}

export function MaterialsTable({ materials, categories, initialShowLowStock = false }: MaterialsTableProps) {
  const router = useRouter()
  const [search, setSearch] = useState("")
  const [categoryFilter, setCategoryFilter] = useState<string>("all")
  const [showLowStock, setShowLowStock] = useState(initialShowLowStock)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [sortCol, setSortCol] = useState<"sku" | "name">("sku")
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc")

  function handleSort(col: "sku" | "name") {
    if (sortCol === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"))
    } else {
      setSortCol(col)
      setSortDir("asc")
    }
  }

  const filteredMaterials = useMemo(() => {
    let result = materials

    if (categoryFilter !== "all") {
      result = result.filter((m) => m.category_id === categoryFilter)
    }

    if (showLowStock) {
      result = result.filter(
        (m) => m.current_stock <= m.min_stock_level && m.min_stock_level > 0
      )
    }

    if (search.trim()) {
      const q = search.toLowerCase().trim()
      result = result.filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.sku.toLowerCase().includes(q) ||
          m.supplier_name?.toLowerCase().includes(q)
      )
    }

    return [...result].sort((a, b) => {
      const valA = sortCol === "name" ? a.name : a.sku
      const valB = sortCol === "name" ? b.name : b.sku
      const cmp = valA.localeCompare(valB, undefined, { numeric: true, sensitivity: "base" })
      return sortDir === "asc" ? cmp : -cmp
    })
  }, [materials, categoryFilter, showLowStock, search, sortCol, sortDir])

  const lowStockCount = useMemo(
    () =>
      materials.filter(
        (m) => m.current_stock <= m.min_stock_level && m.min_stock_level > 0
      ).length,
    [materials]
  )

  const handleDelete = useCallback(
    async (id: string) => {
      setDeletingId(id)
      const result = await deleteMaterial(id)
      setDeletingId(null)
      setConfirmId(null)

      if ("error" in result && result.error) {
        toast.error(friendlyError(result.error))
        return
      }

      toast.success("Material deactivated")
      router.refresh()
    },
    [router]
  )

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search materials..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <p className="text-sm text-muted-foreground">
          {filteredMaterials.length} material{filteredMaterials.length !== 1 ? "s" : ""}
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-1">
        <Button
          variant={categoryFilter === "all" && !showLowStock ? "secondary" : "ghost"}
          size="sm"
          onClick={() => {
            setCategoryFilter("all")
            setShowLowStock(false)
          }}
          className="h-8 text-xs"
        >
          All
        </Button>
        {categories.map((cat) => (
          <Button
            key={cat.id}
            variant={categoryFilter === cat.id ? "secondary" : "ghost"}
            size="sm"
            onClick={() => {
              setCategoryFilter(cat.id)
              setShowLowStock(false)
            }}
            className={cn(
              "h-8 text-xs",
              categoryFilter === cat.id && "font-semibold"
            )}
          >
            {cat.name}
          </Button>
        ))}
        {lowStockCount > 0 && (
          <Button
            variant={showLowStock ? "destructive" : "ghost"}
            size="sm"
            onClick={() => {
              setShowLowStock(!showLowStock)
              setCategoryFilter("all")
            }}
            className="h-8 text-xs"
          >
            <AlertTriangle className="mr-1 h-3 w-3" />
            Low Stock ({lowStockCount})
          </Button>
        )}
      </div>

      {/* Table */}
      {filteredMaterials.length === 0 ? (
        <div className="flex min-h-[200px] items-center justify-center rounded-lg border border-dashed border-border">
          <p className="text-sm text-muted-foreground">
            No materials found matching your criteria.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead>
                  <button
                    type="button"
                    onClick={() => handleSort("sku")}
                    className="flex items-center gap-1 hover:text-foreground transition-colors"
                  >
                    SKU
                    {sortCol === "sku" ? (
                      sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />
                    ) : (
                      <ArrowUpDown className="h-3 w-3 opacity-40" />
                    )}
                  </button>
                </TableHead>
                <TableHead>
                  <button
                    type="button"
                    onClick={() => handleSort("name")}
                    className="flex items-center gap-1 hover:text-foreground transition-colors"
                  >
                    Name
                    {sortCol === "name" ? (
                      sortDir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />
                    ) : (
                      <ArrowUpDown className="h-3 w-3 opacity-40" />
                    )}
                  </button>
                </TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Stock Level</TableHead>
                <TableHead className="text-right">Stock (kg)</TableHead>
                <TableHead className="text-right">Stock (pcs)</TableHead>
                <TableHead className="text-right">Min</TableHead>
                <TableHead>Unit</TableHead>
                <TableHead className="text-right">Weight (kg/pc)</TableHead>
                <TableHead className="text-right">Avg Cost</TableHead>
                <TableHead className="text-right">Stock Value</TableHead>
                <TableHead className="w-[50px]">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredMaterials.map((material) => {
                // Circles are stocked in pcs; the kg column shows pcs × weight per piece
                const circleRow = isCircleMaterial(material) && material.unit === "pcs"
                const circleW = circleRow ? circleWeightFor(material) : null
                return (
                <TableRow key={material.id} className="hover:bg-muted/40">
                  <TableCell className="font-mono text-xs">
                    <Link
                      href={`/inventory/${material.id}`}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {material.sku}
                    </Link>
                  </TableCell>
                  <TableCell className="font-medium">
                    <Link href={`/inventory/${material.id}`} className="hover:underline">
                      {material.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {material.category?.name ?? (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <StockLevelBar
                      current={material.current_stock}
                      minimum={material.min_stock_level}
                    />
                  </TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">
                    {circleRow ? (
                      circleW ? (material.current_stock * circleW).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"
                    ) : (
                      <>
                        {material.current_stock.toLocaleString("en-IN")}
                        {material.circle_type === "non_ib" && material.diameter_mm && material.thickness_mm && (() => {
                          const wpp = calculateCircleWeight(material.diameter_mm, material.thickness_mm, "non_ib")
                          return wpp ? <span className="block text-xs font-normal text-muted-foreground">{wpp.toFixed(4)} kg/pc</span> : null
                        })()}
                      </>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">
                    {circleRow
                      ? material.current_stock.toLocaleString("en-IN")
                      : material.circle_type === "non_ib" && material.diameter_mm && material.thickness_mm
                      ? (() => {
                          const pcs = kgToPieces(material.current_stock, material.diameter_mm, material.thickness_mm, "non_ib")
                          return pcs ? pcs.toLocaleString("en-IN") : "—"
                        })()
                      : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {material.min_stock_level > 0
                      ? material.min_stock_level.toLocaleString("en-IN")
                      : "—"}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {material.unit}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {material.weight_kg != null ? Number(material.weight_kg).toFixed(4) : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">
                    {material.cost_per_unit > 0
                      ? formatCurrency(material.cost_per_unit)
                      : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">
                    {stockValue(material) > 0 ? formatCurrency(stockValue(material)) : "—"}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          disabled={deletingId === material.id}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                          <span className="sr-only">Actions</span>
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem asChild>
                          <Link href={`/inventory/${material.id}`}>
                            <Eye className="h-4 w-4" />
                            View
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link href={`/inventory/${material.id}/edit`}>
                            <Pencil className="h-4 w-4" />
                            Edit
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onClick={() => setConfirmId(material.id)}
                          disabled={deletingId === material.id}
                        >
                          <Trash2 className="h-4 w-4" />
                          Deactivate
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
                )
              })}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell colSpan={10} className="text-right text-sm font-medium">
                  Stock value {filteredMaterials.length === materials.length ? "(all materials)" : "(filtered)"}
                </TableCell>
                <TableCell className="text-right tabular-nums font-bold">
                  {formatCurrency(filteredMaterials.reduce((sum, m) => sum + stockValue(m), 0))}
                </TableCell>
                <TableCell />
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      )}

      <ConfirmDialog
        open={confirmId !== null}
        onOpenChange={(open) => { if (!open) setConfirmId(null) }}
        title="Deactivate Material"
        description="This material will be hidden from active lists but not permanently deleted. Continue?"
        confirmLabel="Deactivate"
        onConfirm={() => confirmId && handleDelete(confirmId)}
        loading={deletingId !== null}
      />
    </div>
  )
}
