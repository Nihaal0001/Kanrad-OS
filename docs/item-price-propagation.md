# Shared item price

The existing `materials.item_price` is now the default planning price for that
material wherever it is used. Houseware and Cookers use the same implementation,
while continuing to read their own section's item master.

Saving the price once in Master Inventory updates current BOM/product costing,
new-order cost estimates, new purchase-order defaults, shortage purchase orders,
and the Add Stock rate suggestion. The aluminium/BOM impact estimate uses the
same current item price. Material and BOM caches expire immediately on save.

The price is per material stock unit. For circles stocked in pieces and ordered
in kg, the PO default converts it to a kg rate using the piece weight. For an IB
circle, its entered plate price is subtracted before deriving the aluminium rate
so the plate is not charged twice. The kg rate is rounded to paise using the
existing currency convention. Manually editing a draft PO's aluminium/unit rate
disables that default for the line; subsequent edits are preserved.

An explicit zero is used as zero. Clearing Item Price restores the existing
fallback: weighted-average material cost for costing/Add Stock, last PO price
for a new stock-up PO. Existing circle-price validation still applies. Actual
scanned invoice prices and already-saved transactions keep their recorded rates.

No schema migration is needed beyond the existing `00109` item-price migration.
This change does not update `materials.cost_per_unit`, stock batches, saved POs,
invoices, saved order-costing totals, or financial-report calculations. A saved
order costing retains its prior average-cost fallback in its material breakdown;
linked order-specific PO prices continue to take precedence.

Files changed:

- `src/lib/costing.ts`
- `src/lib/supabase/types.ts`
- `src/actions/bom.ts`
- `src/actions/inventory.ts`
- `src/actions/finance.ts`
- `src/actions/market-intel.ts`
- `src/app/(dashboard)/products/new/page.tsx`
- `src/app/(dashboard)/products/[id]/edit/page.tsx`
- `src/app/(dashboard)/inventory/purchase-orders/new/page.tsx`
- `src/app/(dashboard)/inventory/add-stock/page.tsx`
- `src/app/(dashboard)/orders/[id]/page.tsx`
- `src/components/products/bom-form.tsx`
- `src/components/products/create-product-sheet.tsx`
- `src/components/products/product-costing-calculator.tsx`
- `src/components/inventory/purchase-order-form.tsx`
- `src/components/inventory/item-price.tsx`
- `src/components/inventory/add-stock-form.tsx`
- `src/components/orders/order-shortage-po.tsx`
- `tests/costing.test.ts`
- `docs/item-price-propagation.md`
