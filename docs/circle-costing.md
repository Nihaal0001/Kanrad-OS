# Circle pricing in costing

The aluminium circle pricing panel has moved out of Item Master into Finance
Costing (including the order detail) and Product Costing in both sections.

Enter a price per kg and choose **Apply to All Circles**. All applicable circle
lines in that costing recalculate at the entered rate. Changing Batch Quantity
then updates the material total and overall cost automatically.

For a piece-counted circle:

`circle cost = weight per piece × price per kg × circles per product × (1 + wastage %) × batch quantity`

For example, one 0.5 kg circle at ₹388/kg costs ₹194 per product and ₹19,400
for 100 products. Two circles per product with 5% wastage cost ₹40,740 for the
same 100-product batch.

Kg-counted BOM lines use their kg requirement directly. The calculation retains
full precision through the batch calculation and rounds when displaying or
saving money. For order costing, the new rate uses the exact BOM requirement,
not the quantity rounded for stock/shortage display.

IB circles also include their plate price per piece. Order costing uses a known
plate price from the linked PO when available; the user can enter/override it
in the circle line. Unknown plate prices or missing weights are flagged and
must be completed before saving, instead of silently excluding the plate cost.

The entered kg rate is scoped to the costing workspace. It does not call the
legacy inventory-wide `applyCirclePricing` action, reprice material masters,
change stock valuation, or edit POs/bills. **Use saved prices** restores the
existing costing prices. Finance **Save/Update Costing** saves the calculated
totals through the existing workflow and records the applied rate and batch
quantity in its existing notes field. Product **Save Costing** retains its
existing behaviour of saving labor/overhead/margin defaults.

The rate stays available when moving from the Finance costing picker to an
order, or when changing products within Product Costing. It resets when that
workspace is left/reloaded. Saved costing totals are not rewritten merely by
entering a rate. No database migration is required.

Implementation files for the move and quantity calculation:

- `src/components/inventory/item-master-table.tsx`
- `src/components/finance/circle-pricing.tsx`
- `src/components/finance/circle-costing-context.tsx`
- `src/components/finance/circle-plate-price.tsx`
- `src/components/finance/order-costing-calculator.tsx`
- `src/components/products/product-costing-calculator.tsx`
- `src/app/(dashboard)/finance/costing/layout.tsx`
- `src/app/(dashboard)/finance/costing/page.tsx`
- `src/app/(dashboard)/finance/costing/[orderId]/page.tsx`
- `src/app/(dashboard)/products/costing/layout.tsx`
- `src/actions/inventory.ts`
- `src/actions/finance.ts`
- `src/lib/costing.ts`
- `tests/costing.test.ts`
- `docs/circle-costing.md`
