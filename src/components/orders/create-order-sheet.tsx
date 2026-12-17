"use client"

import { roundMoney } from "@/lib/utils"
import { useTransition } from "react"
import { useRouter } from "@/lib/portal/navigation"
import { useForm, useFieldArray, Controller } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { orderSchema, type OrderFormData } from "@/lib/validators/order"
import { createOrder } from "@/actions/orders"
import { getOrderFormOptions } from "@/actions/order-form-options"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { DatePicker } from "@/components/ui/date-picker"
import { Separator } from "@/components/ui/separator"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet"
import { CustomerSelect } from "@/components/orders/customer-select"
import { ProductSelect } from "@/components/orders/product-select"
import { useState } from "react"
import { submitOnce } from "@/lib/request-id"
import { saveFailureMessage } from "@/lib/save-feedback"
import { useUnsavedChanges } from "@/components/shared/use-unsaved-changes"
import { GstRateField } from "@/components/orders/gst-rate-field"

function fmt(n: number) {
  return n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function CreateOrderSheet() {
  const router = useRouter()
  const [{ customers, products }, setOptions] = useState<Awaited<ReturnType<typeof getOrderFormOptions>>>({ customers: [], products: [] })
  const [loadingOptions, setLoadingOptions] = useState(false)
  const [open, setOpen] = useState(false)
  const [isPending, startTransition] = useTransition()

  const form = useForm<OrderFormData>({
    resolver: zodResolver(orderSchema),
    defaultValues: {
      customer_id: "",
      description: "",
      deadline: "",
      priority: "normal",
      gst_rate: 18,
      payment_terms: 30,
      notes: "",
      items: [{ product_variant: "", size: "", color: "", quantity: 1, unit_price: 0, hsn_code: "", thickness_mm: null }],
    },
  })

  const { fields, append, remove } = useFieldArray({ control: form.control, name: "items" })
  const { markSaved, confirmClose } = useUnsavedChanges(open && form.formState.isDirty, isPending)

  const watchedItems = form.watch("items")
  const orderValue = watchedItems.reduce(
    (sum, item) => roundMoney(sum + (Number(item.quantity) || 0) * (Number(item.unit_price) || 0)),
    0
  )

  function handleProductChange(idx: number, name: string) {
    form.setValue(`items.${idx}.product_variant`, name, { shouldValidate: true, shouldDirty: true })
    const p = products.find((p) => p.name === name)
    if (p && p.materialCost > 0) {
      form.setValue(`items.${idx}.unit_price`, Math.round(p.materialCost * 100) / 100)
    }
  }

  async function handleOpen() {
    if (loadingOptions) return
    setLoadingOptions(true)
    try {
      const options = await getOrderFormOptions()
      setOptions(options)
      form.reset({
        customer_id: "",
        description: "",
        deadline: "",
        priority: "normal",
        gst_rate: 18,
        payment_terms: 30,
        notes: "",
        items: [{ product_variant: "", size: "", color: "", quantity: 1, unit_price: 0, hsn_code: "", thickness_mm: null }],
      })
      setOpen(true)
    } catch {
      toast.error("Could not load order options. Please try New Order again.")
    } finally {
      setLoadingOptions(false)
    }
  }

  function onSubmit(data: OrderFormData, asDraft?: boolean) {
    startTransition(async () => {
      try {
        const result = await submitOnce("createOrder", (request_id) => createOrder({ request_id, ...data, status: asDraft ? "draft" : "confirmed" }))
        if (result && "error" in result && result.error) { toast.error(result.error); return }
        if (result && "data" in result && result.data) {
          toast.success("Order created")
          markSaved()
          setOpen(false)
          router.push(`/orders/${result.data.id}`)
        }
      } catch (error) {
        toast.error(saveFailureMessage(error))
      }
    })
  }

  return (
    <>
      <Button onClick={handleOpen} disabled={loadingOptions} aria-busy={loadingOptions}>
        {loadingOptions ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
        New Order
      </Button>

      <Sheet open={open} onOpenChange={next => { if (next || confirmClose()) setOpen(next) }}>
        <SheetContent side="right" className="w-full sm:max-w-md flex flex-col p-0">
          <SheetHeader className="px-6 pt-6 pb-4 border-b">
            <SheetTitle>New Order</SheetTitle>
            <SheetDescription>Create a new customer production order</SheetDescription>
          </SheetHeader>

          <form aria-busy={isPending} onSubmit={form.handleSubmit((d) => onSubmit(d))} className="flex flex-col flex-1 overflow-hidden">
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">

              {/* Customer */}
              <div className="space-y-1.5">
                <Label>Customer *</Label>
                <CustomerSelect
                  value={form.watch("customer_id")}
                  onChange={(v) => {
                    form.setValue("customer_id", v, { shouldValidate: true, shouldDirty: true })
                    const c = customers.find((x) => x.id === v)
                    form.setValue("payment_terms", c?.payment_terms ?? 30, { shouldValidate: true })
                  }}
                  customers={customers}
                  placeholder="Select a customer"
                  addLabel="Add New Customer"
                />
                {form.formState.errors.customer_id && (
                  <p className="text-xs text-destructive">{form.formState.errors.customer_id.message}</p>
                )}
              </div>


              {/* Payment terms */}
              <div className="space-y-1.5">
                <Label>Payment Terms (days) *</Label>
                <Input
                  type="number"
                  min={0}
                  max={365}
                  step="1"
                  placeholder="e.g. 30"
                  {...form.register("payment_terms", { valueAsNumber: true })}
                />
                {form.formState.errors.payment_terms ? (
                  <p className="text-xs text-destructive">{form.formState.errors.payment_terms.message}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">Filled from the customer&apos;s terms — change it for this order if needed. The invoice falls due this many days after it is raised.</p>
                )}
              </div>

              <GstRateField value={form.watch("gst_rate")} onChange={(v) => form.setValue("gst_rate", v, { shouldValidate: true, shouldDirty: true })} />

              {/* Deadline */}
              <div className="space-y-1.5">
                <Label>Deadline *</Label>
                <Controller
                  control={form.control}
                  name="deadline"
                  render={({ field }) => (
                    <DatePicker value={field.value ?? ""} onChange={field.onChange} />
                  )}
                />
                {form.formState.errors.deadline && (
                  <p className="text-xs text-destructive">{form.formState.errors.deadline.message}</p>
                )}
              </div>

              {/* Products */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label>Products *</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => append({ product_variant: "", size: "", color: "", quantity: 1, unit_price: 0, hsn_code: "", thickness_mm: null })}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </Button>
                </div>
                {form.formState.errors.items && typeof form.formState.errors.items.message === "string" && (
                  <p className="text-xs text-destructive">{form.formState.errors.items.message}</p>
                )}

                {fields.map((field, idx) => {
                  const itemErrors = form.formState.errors.items?.[idx]
                  return (
                    <div key={field.id} className="rounded-lg border border-border p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 space-y-1">
                          <ProductSelect
                            value={form.watch(`items.${idx}.product_variant`) || ""}
                            onChange={(v) => handleProductChange(idx, v)}
                            products={products}
                            placeholder="Select product from BOM…"
                          />
                          {itemErrors?.product_variant && (
                            <p className="text-xs text-destructive">{itemErrors.product_variant.message}</p>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:text-destructive"
                          onClick={() => remove(idx)}
                          disabled={fields.length === 1}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1.5">
                          <Label htmlFor={`order-qty-${field.id}`}>Quantity (pcs)</Label>
                          <Input
                            id={`order-qty-${field.id}`}
                            type="number"
                            min={1}
                            placeholder="Quantity"
                            {...form.register(`items.${idx}.quantity`, { valueAsNumber: true })}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`order-price-${field.id}`}>Unit price (₹)</Label>
                          <Input
                            id={`order-price-${field.id}`}
                            type="number"
                            min={0}
                            step="0.01"
                            placeholder="Unit price (₹)"
                            {...form.register(`items.${idx}.unit_price`, { valueAsNumber: true })}
                          />
                        </div>
                      </div>
                      {itemErrors?.quantity && (
                        <p className="text-xs text-destructive">{itemErrors.quantity.message}</p>
                      )}
                    </div>
                  )
                })}
              </div>

              <Separator />

              {/* Order Value */}
              <div className="rounded-lg bg-muted/40 px-4 py-3 flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Order Value</span>
                <span className="text-xl font-bold tabular-nums">
                  {orderValue > 0 ? `₹${fmt(orderValue)}` : "—"}
                </span>
              </div>

            </div>

            <div className="border-t px-6 py-4 flex flex-wrap justify-end gap-3 sm:flex-nowrap">
              <Button type="button" variant="outline" onClick={() => { if (confirmClose()) setOpen(false) }} disabled={isPending}>
                Cancel
              </Button>
              <Button type="button" variant="secondary" disabled={isPending}
                onClick={() => form.handleSubmit((d) => onSubmit(d, true))()}>
                {isPending ? "Saving…" : "Save as Draft"}
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Creating…" : "Confirm Order"}
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </>
  )
}
