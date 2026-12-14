"use client"

import { DeactivateMaterialDialog } from "@/components/inventory/deactivate-material-dialog"
import { useState, useMemo } from "react"
import Link from "@/components/portal/link"
import { useRouter } from "@/lib/portal/navigation"
import { MoreHorizontal, Search, Pencil, Trash2, Download } from "lucide-react"

import type { MaterialWithCategory } from "@/lib/supabase/types"
import { todayIST } from "@/lib/utils"
import { downloadExcel } from "@/lib/export"
import { ItemPrice } from "@/components/inventory/item-price"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import {
  Table,
  TableBody,
  TableCell,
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

interface ItemMasterTableProps {
  materials: MaterialWithCategory[]
  categories: Array<{ id: string; name: string }>
  isAdmin: boolean
}

export function ItemMasterTable({ materials, categories, isAdmin }: ItemMasterTableProps) {
  const router = useRouter()
  const [search, setSearch] = useState("")
  const [categoryFilter, setCategoryFilter] = useState<string>("all")
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const materialName = (id: string) => materials.find((m) => m.id === id)?.name ?? "this material"

  const filteredMaterials = useMemo(() => {
    let result = materials

    if (categoryFilter !== "all") {
      result = result.filter((m) => m.category_id === categoryFilter)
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

    return result
  }, [materials, categoryFilter, search])
  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search by name, SKU or supplier…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <div className="flex items-center gap-2">
          <p className="text-sm text-muted-foreground">
            {filteredMaterials.length} material{filteredMaterials.length !== 1 ? "s" : ""}
          </p>
          <Button size="sm" variant="outline" onClick={() => downloadExcel(
            filteredMaterials.map(m => ({
              sku: m.sku,
              name: m.name,
              category: m.category?.name ?? "",
              unit: m.unit,
              current_stock: m.current_stock,
              min_stock_level: m.min_stock_level ?? "",
              cost_per_unit: m.cost_per_unit ?? "",
              item_price: m.item_price ?? "",
              supplier: m.supplier_name ?? "",
              notes: m.notes ?? "",
              is_active: m.is_active ? "Yes" : "No",
            })),
            [
              { key: "sku", label: "SKU" },
              { key: "name", label: "Name" },
              { key: "category", label: "Category" },
              { key: "unit", label: "Unit" },
              { key: "current_stock", label: "Current Stock" },
              { key: "min_stock_level", label: "Min Stock Level" },
              { key: "cost_per_unit", label: "Cost Per Unit (₹)" },
              { key: "item_price", label: "Item Price (₹)" },
              { key: "supplier", label: "Supplier" },
              { key: "notes", label: "Notes" },
              { key: "is_active", label: "Active" },
            ],
            `item-master-${todayIST()}.xlsx`,
            "Item Master"
          )}>
            <Download className="h-4 w-4 mr-1.5" />
            Export Excel
          </Button>
        </div>
      </div>

      {/* Category filters */}
      <div className="flex flex-wrap gap-1">
        <Button
          variant={categoryFilter === "all" ? "secondary" : "ghost"}
          size="sm"
          onClick={() => setCategoryFilter("all")}
          className="h-8 text-xs"
        >
          All
        </Button>
        {categories.map((cat) => (
          <Button
            key={cat.id}
            variant={categoryFilter === cat.id ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setCategoryFilter(cat.id)}
            className="h-8 text-xs"
          >
            {cat.name}
          </Button>
        ))}
      </div>

      {/* Table */}
      {filteredMaterials.length === 0 ? (
        <div className="flex min-h-[200px] items-center justify-center rounded-lg border border-dashed border-border">
          <p className="text-sm text-muted-foreground">No materials found.</p>
        </div>
      ) : (
        <div className="rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead>SKU</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Unit</TableHead>
                <TableHead>Item Price</TableHead>
                <TableHead className="text-right">Weight (kg/pc)</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead className="w-[50px]">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredMaterials.map((material) => (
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
                    {material.category?.name ? (
                      <Badge variant="outline">{material.category.name}</Badge>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{material.unit}</TableCell>
                  <TableCell><ItemPrice id={material.id} price={material.item_price} canEdit={isAdmin} /></TableCell>
                  <TableCell className="text-right tabular-nums">
                    {material.weight_kg != null ? Number(material.weight_kg).toFixed(4) : "—"}
                  </TableCell>
                  <TableCell>
                    {material.supplier_name ?? (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                          <span className="sr-only">Actions</span>
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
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
                        >
                          <Trash2 className="h-4 w-4" />
                          Deactivate
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <DeactivateMaterialDialog
        material={confirmId ? { id: confirmId, name: materialName(confirmId) } : null}
        onClose={() => setConfirmId(null)}
        onDone={() => { setConfirmId(null); router.refresh() }}
      />
    </div>
  )
}
