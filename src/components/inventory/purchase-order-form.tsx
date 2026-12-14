"use client"

import { circleLineFromKg, circleWeightFor, isCircleMaterial, effectiveCostPerUnit, itemPricePerKg, savedItemPrice } from "@/lib/costing"
import { useRef, useState, useEffect } from "react"
import { useRouter } from "@/lib/portal/navigation"
import { Controller, useForm, useFieldArray, type FieldErrors } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Plus, Trash2, Loader2, Check, ShoppingCart } from "lucide-react"
import { toast } from "sonner"

import { purchaseOrderSchema, type PurchaseOrderFormData } from "@/lib/validators/inventory"
import { createPurchaseOrder, getLastPurchasePrice } from "@/actions/inventory"
import { formatCurrency, formatDate, friendlyError, cn, todayIST } from "@/lib/utils"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { DatePicker } from "@/components/ui/date-picker"
import { Separator } from "@/components/ui/separator"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { submitOnce } from "@/lib/request-id"
import { saveFailureMessage } from "@/lib/save-feedback"
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes"

export interface POMaterialOption {
  id: string
  name: string
  sku: string
  unit: string
  cost_per_unit: number
  item_price?: number | null
  category_name?: string | null
  circle_type?: "ib" | "non_ib" | null
  weight_kg?: number | null
  diameter_mm?: number | null
  thickness_mm?: number | null
}

export interface POSupplierOption {
  id: string
  name: string
  company: string | null
}

interface PurchaseOrderFormProps {
  materials: POMaterialOption[]
  suppliers: POSupplierOption[]
}

function firstFormError(value: unknown): string | null {
  if (!value || typeof value !== "object") return null
  if ("message" in value && typeof value.message === "string") return value.message
  for (const child of Object.values(value)) {
    const message = firstFormError(child)
    if (message) return message
  }
  return null
}

// ── Material combobox ───────────────────────────────────────────────────────
interface MaterialComboboxProps {
  materials: POMaterialOption[]
  value: string
  onChange: (id: string) => void
}

function MaterialCombobox({ materials, value, onChange }: MaterialComboboxProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [focused, setFocused] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const selected = materials.find((m) => m.id === value)

  const filtered = materials.filter((m) => {
    if (!query.trim()) return true
    const q = query.toLowerCase()
    return m.name.toLowerCase().includes(q) || m.sku.toLowerCase().includes(q)
  })

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
        setFocused(false)
        setQuery("")
      }
    }
    document.addEventListener("mousedown", handleClick)
    return () => document.removeEventListener("mousedown", handleClick)
  }, [])

  const displayValue = focused ? query : (selected ? `${selected.sku} — ${selected.name}` : "")

  return (
    <div ref={containerRef} className="relative">
      <Input
        className="h-9 text-sm"
        placeholder="Search by name or SKU…"
        value={displayValue}
        onFocus={() => {
          setFocused(true)
          setQuery("")
          setOpen(true)
        }}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
        }}
      />
      {open && (
        <div className="absolute z-50 mt-1 w-full min-w-[280px] rounded-md border bg-popover shadow-lg max-h-64 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="py-4 text-center text-xs text-muted-foreground">No materials found</div>
          ) : (
            filtered.map((m) => (
              <button
                key={m.id}
                type="button"
                className={cn(
                  "w-full px-3 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground flex items-start gap-2",
                  m.id === value && "bg-accent/40"
                )}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(m.id)
                  setOpen(false)
                  setFocused(false)
                  setQuery("")
                }}
              >
                {m.id === value ? (
                  <Check className="h-3.5 w-3.5 mt-0.5 shrink-0 text-primary" />
                ) : (
                  <span className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="flex flex-col min-w-0">
                  <span className="truncate">
                    <span className="font-mono text-xs text-muted-foreground mr-1.5">{m.sku}</span>
                    {m.name}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {savedItemPrice(m) != null ? "Item price" : "Last cost"} ₹{effectiveCostPerUnit(m)}/{m.unit}
                    {m.category_name && <span className="ml-2">· {m.category_name}</span>}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

// ── PurchaseOrderForm ────────────────────────────────────────────────────────
export function PurchaseOrderForm({ materials, suppliers }: PurchaseOrderFormProps) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  // Keep the text the user is actively typing separate from the derived pieces
  // fields, so recalculation can never overwrite the kg input mid-keystroke.
  const [circleKgInputs, setCircleKgInputs] = useState<Record<string, string>>({})
  const [circlePriceInputs, setCirclePriceInputs] = useState<Record<string, string>>({})
  const [circlePlateInputs, setCirclePlateInputs] = useState<Record<string, string>>({})
  const [priceDates, setPriceDates] = useState<Record<string, string | null>>({})
  const [priceLoading, setPriceLoading] = useState<Record<string, boolean>>({})
  const priceRequests = useRef<Record<string, number>>({})
  const itemPriceDefaults = useRef<Record<string, POMaterialOption>>({})
  const materialsMap = Object.fromEntries(materials.map((m) => [m.id, m]))

  const form = useForm<PurchaseOrderFormData>({
    resolver: zodResolver(purchaseOrderSchema),
    defaultValues: {
      supplier_id: "",
      order_date: todayIST(),
      expected_date: "",
      tax_rate: 0,
      payment_terms: 45,
      notes: "Stock-up purchase order — not tied to a specific customer order",
      reference_no: "",
      other_references: "",
      dispatched_through: "",
      destination: "",
      terms_of_delivery: "",
      mode_of_payment: "",
      order_ids: [],
      items: [{ material_id: "", quantity_ordered: 0, unit_price: Number.NaN, order_unit: "pcs", weight_kg: null, quantity_kg: null, price_per_kg: null, ib_plate_price: null }],
    },
  })

  const { fields, append, remove } = useFieldArray({ control: form.control, name: "items" })
  const watchedItems = form.watch("items")

  // A circle PO is entered only in kg. The pieces equivalent is kept internally for
  // receiving and stock, and is never written back into the visible quantity field.
  function recomputeCircle(index: number, changes: Partial<PurchaseOrderFormData["items"][number]> = {}) {
    const it = { ...form.getValues(`items.${index}`), ...changes }
    const m = materialsMap[it.material_id]
    if (!m || !isCircleMaterial(m)) return
    const weight = circleWeightFor(m)
    const kg = Number(it.quantity_kg) || 0
    const perKg = Number(it.price_per_kg) || 0
    const plate = Number(it.ib_plate_price) || 0
    if (weight && weight > 0 && kg > 0 && perKg > 0) {
      const { pieces, unitPrice } = circleLineFromKg(kg, perKg, weight, m.circle_type === "ib" ? plate : 0)
      form.setValue(`items.${index}.quantity_ordered`, pieces, { shouldValidate: true })
      form.setValue(`items.${index}.unit_price`, unitPrice, { shouldValidate: true })
    } else {
      form.setValue(`items.${index}.quantity_ordered`, 0)
      form.setValue(`items.${index}.unit_price`, 0)
    }
  }

  function purchaseLineAmount(item: PurchaseOrderFormData["items"][number] | undefined) {
    if (!item) return 0
    const material = materialsMap[item.material_id]
    if (material && isCircleMaterial(material) && item.quantity_kg && item.price_per_kg) {
      return Math.round((item.quantity_kg * item.price_per_kg + (item.quantity_ordered || 0) * (item.ib_plate_price || 0)) * 100) / 100
    }
    return (item.quantity_ordered || 0) * (item.unit_price || 0)
  }

  const totalAmount = watchedItems.reduce((sum, item) => sum + purchaseLineAmount(item), 0)

  async function onSubmit(data: PurchaseOrderFormData) {
    setLoading(true)
    try {
      const result = await submitOnce("createPurchaseOrder", (request_id) => createPurchaseOrder({ ...data, request_id }))
      if (result && "error" in result && result.error) {
        toast.error(friendlyError(result.error))
        return
      }
      if (result && "data" in result && result.data) {
        toast.success("Purchase order raised")
        markSaved()
        router.push(`/inventory/purchase-orders/${result.data.id}`)
      }
    } catch (err) {
      toast.error(saveFailureMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const { markSaved } = useUnsavedChanges(form.formState.isDirty, loading)

  function onInvalid(errors: FieldErrors<PurchaseOrderFormData>) {
    const message = firstFormError(errors) ?? "Please check the required fields and try again."
    toast.error(`Purchase order not created: ${message}`)
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit, onInvalid)} className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Order Details</CardTitle>
          <CardDescription>
            Stock up on materials ahead of season — this purchase order isn&apos;t tied to a specific customer order
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Supplier *</Label>
              <Select
                value={form.watch("supplier_id")}
                onValueChange={(v) => form.setValue("supplier_id", v, { shouldValidate: true, shouldDirty: true })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select a supplier" />
                </SelectTrigger>
                <SelectContent>
                  {suppliers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}{s.company ? ` (${s.company})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {form.formState.errors.supplier_id && (
                <p className="text-xs text-destructive">{form.formState.errors.supplier_id.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>Order Date</Label>
              <DatePicker
                value={form.watch("order_date")}
                onChange={(v) => form.setValue("order_date", v, { shouldValidate: true, shouldDirty: true })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Expected Delivery</Label>
              <DatePicker
                value={form.watch("expected_date")}
                onChange={(v) => form.setValue("expected_date", v, { shouldDirty: true })}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Tax % *</Label>
              <Input
                type="number"
                min={0}
                max={100}
                step="0.01"
                placeholder="e.g. 18"
                {...form.register("tax_rate", { valueAsNumber: true })}
              />
              {form.formState.errors.tax_rate && (
                <p className="text-xs text-destructive">{form.formState.errors.tax_rate.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>Payment Terms (days) *</Label>
              <Input
                type="number"
                min={0}
                max={365}
                step="1"
                placeholder="e.g. 45"
                {...form.register("payment_terms", { valueAsNumber: true })}
              />
              {form.formState.errors.payment_terms && (
                <p className="text-xs text-destructive">{form.formState.errors.payment_terms.message}</p>
              )}
            </div>
          </div>
          <details className="group rounded-xl border border-border bg-muted/20 open:bg-card">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium marker:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              More order details <span className="font-normal text-muted-foreground">(optional)</span>
            </summary>
            <div className="grid gap-4 border-t px-4 py-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Reference No.</Label>
                <Input placeholder="Defaults to voucher no." {...form.register("reference_no")} />
              </div>
              <div className="space-y-1.5">
                <Label>Mode/Terms of Payment</Label>
                <Input {...form.register("mode_of_payment")} />
              </div>
              <div className="space-y-1.5">
                <Label>Dispatched Through</Label>
                <Input {...form.register("dispatched_through")} />
              </div>
              <div className="space-y-1.5">
                <Label>Destination</Label>
                <Input {...form.register("destination")} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Terms of Delivery</Label>
                <Input {...form.register("terms_of_delivery")} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Notes</Label>
                <textarea
                  className="flex min-h-[80px] w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  {...form.register("notes")}
                />
              </div>
            </div>
          </details>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5" />
            Items
          </CardTitle>
          <CardDescription>Add materials and enter the quantity you are ordering. Circles are ordered in kg and received in pieces.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="hidden lg:grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)_40px] gap-4 text-xs font-medium text-muted-foreground uppercase tracking-wide px-4">
            <span>Material</span>
            <span>Order Quantity</span>
            <span>Purchase Price</span>
            <span className="text-right">Amount</span>
            <span />
          </div>

          {fields.map((field, index) => {
            const item = watchedItems[index]
            const mat = item ? materialsMap[item.material_id] : null
            const circle = !!mat && isCircleMaterial(mat)
            const amount = purchaseLineAmount(item)

            return (
              <div
                key={field.id}
                className="grid grid-cols-1 gap-4 items-start rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)_40px]"
              >
                <div className="space-y-1.5">
                  <Label className="lg:hidden text-xs">Material</Label>
                  <MaterialCombobox
                    materials={materials}
                    value={item?.material_id || ""}
                    onChange={(id) => {
                      const m = materialsMap[id]
                      const request = (priceRequests.current[field.id] ?? 0) + 1
                      priceRequests.current[field.id] = request
                      delete itemPriceDefaults.current[field.id]
                      setPriceDates((current) => ({ ...current, [field.id]: null }))
                      setPriceLoading((current) => ({ ...current, [field.id]: true }))
                      form.setValue(`items.${index}.material_id`, id, { shouldValidate: true, shouldDirty: true })
                      form.setValue(`items.${index}.unit_price`, Number.NaN)
                      form.setValue(`items.${index}.weight_kg`, null)
                      setCircleKgInputs((current) => ({ ...current, [field.id]: "" }))
                      setCirclePlateInputs((current) => ({ ...current, [field.id]: "" }))
                      if (m && isCircleMaterial(m)) {
                        form.setValue(`items.${index}.order_unit`, "kg")
                        form.setValue(`items.${index}.quantity_kg`, null)
                        form.setValue(`items.${index}.price_per_kg`, null)
                        setCirclePriceInputs((current) => ({ ...current, [field.id]: "" }))
                        form.setValue(`items.${index}.ib_plate_price`, null)
                        form.setValue(`items.${index}.quantity_ordered`, 0)
                        form.setValue(`items.${index}.unit_price`, 0)
                      } else {
                        form.setValue(`items.${index}.order_unit`, "pcs")
                        form.setValue(`items.${index}.quantity_kg`, null)
                        form.setValue(`items.${index}.price_per_kg`, null)
                        setCirclePriceInputs((current) => ({ ...current, [field.id]: "" }))
                        form.setValue(`items.${index}.ib_plate_price`, null)
                      }
                      void getLastPurchasePrice(id).then((result) => {
                        if (priceRequests.current[field.id] !== request || form.getValues(`items.${index}.material_id`) !== id) return
                        setPriceLoading((current) => ({ ...current, [field.id]: false }))
                        if ("error" in result) return
                        const last = result.data
                        const currentMaterial = m ? { ...m, item_price: result.item_price } : null
                        const masterPrice = savedItemPrice(currentMaterial)
                        const isCircle = currentMaterial && isCircleMaterial(currentMaterial)
                        const price = masterPrice != null
                          ? isCircle ? itemPricePerKg(currentMaterial, form.getValues(`items.${index}.ib_plate_price`) ?? 0) : masterPrice
                          : isCircle ? last?.price_per_kg : last?.unit_price
                        if (isCircle && masterPrice != null && currentMaterial) itemPriceDefaults.current[field.id] = currentMaterial
                        if (price == null) return
                        if (isCircle) {
                          form.setValue(`items.${index}.price_per_kg`, Number(price), { shouldValidate: true })
                          setCirclePriceInputs((current) => ({ ...current, [field.id]: String(price) }))
                          recomputeCircle(index, { price_per_kg: Number(price) })
                        } else {
                          form.setValue(`items.${index}.unit_price`, Number(price), { shouldValidate: true })
                        }
                        setPriceDates((current) => ({ ...current, [field.id]: masterPrice == null ? last?.order_date ?? null : null }))
                      }).catch(() => {
                        if (priceRequests.current[field.id] === request) setPriceLoading((current) => ({ ...current, [field.id]: false }))
                      })
                    }}
                  />
                  {mat?.circle_type === "ib" && (
                    <div className="space-y-1 pt-1">
                      <Label className="text-xs block pt-1">IB plate price / piece *</Label>
                      <Controller
                        control={form.control}
                        name={`items.${index}.ib_plate_price`}
                        render={({ field: plateField }) => (
                          <Input
                            ref={plateField.ref}
                            name={plateField.name}
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="0.01"
                            className="h-9"
                            placeholder="₹ per plate"
                            value={circlePlateInputs[field.id] ?? (plateField.value == null ? "" : String(plateField.value))}
                            onBlur={plateField.onBlur}
                            onChange={(event) => {
                              const raw = event.target.value
                              setCirclePlateInputs((current) => ({ ...current, [field.id]: raw }))
                              const platePrice = raw === "" ? null : Number(raw)
                              plateField.onChange(platePrice)
                              const master = itemPriceDefaults.current[field.id]
                              if (master) {
                                const rate = itemPricePerKg(master, platePrice ?? 0)
                                form.setValue(`items.${index}.price_per_kg`, rate, { shouldValidate: true })
                                setCirclePriceInputs(current => ({ ...current, [field.id]: rate == null ? "" : String(rate) }))
                                recomputeCircle(index, { ib_plate_price: platePrice, price_per_kg: rate })
                              } else recomputeCircle(index, { ib_plate_price: platePrice })
                            }}
                          />
                        )}
                      />
                    </div>
                  )}
                  {form.formState.errors.items?.[index]?.material_id && (
                    <p className="text-xs text-destructive">{form.formState.errors.items[index].material_id?.message}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label className="lg:hidden text-xs">Order quantity {circle ? "(kg)" : mat ? `(${mat.unit})` : ""}</Label>
                  {circle ? (
                    <Controller
                      control={form.control}
                      name={`items.${index}.quantity_kg`}
                      render={({ field: kgField }) => (
                        <Input
                          ref={kgField.ref}
                          name={kgField.name}
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="0.01"
                          className="h-11 text-base"
                          placeholder="Quantity in kg"
                          value={circleKgInputs[field.id] ?? (kgField.value == null ? "" : String(kgField.value))}
                          onBlur={kgField.onBlur}
                          onChange={(event) => {
                            const raw = event.target.value
                            setCircleKgInputs((current) => ({ ...current, [field.id]: raw }))
                            const quantityKg = raw === "" ? null : Number(raw)
                            kgField.onChange(quantityKg)
                            recomputeCircle(index, { quantity_kg: quantityKg })
                          }}
                        />
                      )}
                    />
                  ) : (
                    <Input
                      type="number"
                      min={0}
                      step={circle ? "1" : "0.01"}
                      className="h-11"
                      placeholder="0"
                      {...form.register(`items.${index}.quantity_ordered`, {
                        valueAsNumber: true,
                        onChange: () => recomputeCircle(index),
                      })}
                    />
                  )}
                </div>

                <div className="space-y-1">
                  <Label className={circle ? "text-xs" : "lg:hidden text-xs"}>{circle ? "Aluminium price / kg *" : "Price / Unit"}</Label>
                  {circle ? (
                    <Controller
                      control={form.control}
                      name={`items.${index}.price_per_kg`}
                      render={({ field: priceField }) => (
                        <div className="relative">
                          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
                          <Input
                            ref={priceField.ref}
                            name={priceField.name}
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="0.01"
                            className="h-11 pl-7 text-base"
                            placeholder="Price per kg"
                            value={circlePriceInputs[field.id] ?? (priceField.value == null ? "" : String(priceField.value))}
                            onBlur={priceField.onBlur}
                            onChange={(event) => {
                              priceRequests.current[field.id] = (priceRequests.current[field.id] ?? 0) + 1
                              delete itemPriceDefaults.current[field.id]
                              setPriceLoading((current) => ({ ...current, [field.id]: false }))
                              setPriceDates((current) => ({ ...current, [field.id]: null }))
                              const raw = event.target.value
                              setCirclePriceInputs((current) => ({ ...current, [field.id]: raw }))
                              const aluminiumPrice = raw === "" ? null : Number(raw)
                              priceField.onChange(aluminiumPrice)
                              recomputeCircle(index, { price_per_kg: aluminiumPrice })
                            }}
                          />
                        </div>
                      )}
                    />
                  ) : (
                    <Controller control={form.control} name={`items.${index}.unit_price`} render={({ field: priceField }) => (
                      <Input
                        ref={priceField.ref} name={priceField.name} onBlur={priceField.onBlur}
                        type="number" min={0} step="0.01" className="h-11" placeholder="Price per unit"
                        value={Number.isFinite(priceField.value) ? priceField.value : ""}
                        onChange={(event) => {
                          priceRequests.current[field.id] = (priceRequests.current[field.id] ?? 0) + 1
                          delete itemPriceDefaults.current[field.id]
                          setPriceLoading((current) => ({ ...current, [field.id]: false }))
                          setPriceDates((current) => ({ ...current, [field.id]: null }))
                          priceField.onChange(event.target.value === "" ? Number.NaN : Number(event.target.value))
                        }}
                      />
                    )} />
                  )}
                  {priceLoading[field.id] && <p className="text-xs text-muted-foreground">Looking up last PO price…</p>}
                  {priceDates[field.id] && <p className="text-xs text-muted-foreground">Last purchased {formatDate(priceDates[field.id]!)}</p>}
                </div>

                <div className="flex min-h-11 flex-col items-start justify-center text-sm font-medium tabular-nums sm:items-end">
                  <span className="text-xs font-normal text-muted-foreground lg:hidden">Amount</span>
                  <span>{formatCurrency(amount)}</span>
                  {circle && (item?.unit_price ?? 0) > 0 && (
                    <span className="mt-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      Inventory ₹{Number(item?.unit_price ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}/pc
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-end lg:justify-center h-11">
                  {fields.length > 1 && (
                    <button
                      type="button"
                      onClick={() => remove(index)}
                      aria-label={`Remove material ${index + 1}`}
                      className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            )
          })}

          {form.formState.errors.items?.root && (
            <p className="text-sm text-destructive">{form.formState.errors.items.root.message}</p>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => append({ material_id: "", quantity_ordered: 0, unit_price: Number.NaN, order_unit: "pcs", weight_kg: null, quantity_kg: null, price_per_kg: null, ib_plate_price: null })}
          >
            <Plus className="h-4 w-4" />
            Add Material
          </Button>

          <Separator />

          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <p className="text-sm text-muted-foreground">Total (before tax)</p>
              <p className="text-2xl font-bold tabular-nums">{formatCurrency(totalAmount)}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={() => router.push("/inventory/purchase-orders")}
          disabled={loading}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={loading}>
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          {loading ? "Raising…" : "Raise Purchase Order"}
        </Button>
      </div>
    </form>
  )
}
