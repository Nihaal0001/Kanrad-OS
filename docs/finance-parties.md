# Finance party additions

The shared Finance implementation serves Houseware (`public`) and Cookers
(`cooker`). No navigation, colours, existing reports, or amount calculations are
changed by this feature. New controls are appended to the existing screens.

## Where to use it

- Finance Overview and Payment Calendar have an appended **Party search** panel.
  Type part of a customer/supplier name, or a code when the master has one, then
  select a suggestion. Matching is case-insensitive and treats input literally.
- The panel lists the selected party's sales invoices, purchase bills, customer
  payments, supplier payments, expenses, credit notes, order costings and journal
  entries, including historical and cancelled documents. It shows date, type,
  reference, status, amount, count and sum, plus a calendar of those exact rows.
- The panel total is the sum of the amounts listed, not an outstanding balance.
  Documents, settlements and their accounting journals are separate listed
  entries. Journal amounts use total debits, not debits plus credits. Existing
  dashboard totals and reports do not use this new sum.
- Calendar dates use a document's due date when present, otherwise its entry
  date. The history calendar initially opens to its most recent entry.
- The existing payment calendar has a separate **Party** filter, defaulting to
  **All parties**. Its existing direction filters, summary cards, amounts and
  schedule inclusion rules are preserved. Party names are added to day cells.
- Optional party selectors are appended to sales invoice, purchase bill, credit
  note and expense forms, including imported expense review. Purchase bills keep
  their existing supplier-name field. Payments inherit the party through their
  existing invoice link; costings through their order link. Generated journals
  inherit the party through their existing source reference.
- Expand a standalone/manual journal to assign or clear its optional party.
  The added action changes only its party links and uses the existing update RLS.

Blank legacy parties remain blank. Parties with no entries show an empty state.
Stable customer IDs and linked purchase-order supplier IDs take precedence over
snapshot names. An unlinked snapshot matches a master only if its name is an
unambiguous exact match within its customer/supplier type. Unmatched or ambiguous
names remain searchable as **saved name** suggestions without modifying any
master records. A customer and supplier with the same name remain separate.

## Migration and rollout

Apply `supabase/migrations/00110_finance_parties.sql` before deploying the new
party assignment controls. This script is included but has not been run against
Supabase as part of this change.

It adds nullable `customer_id` and `supplier_id` foreign keys and indexes to
`expenses` and `journal_entries` in **both** schemas. Two optional foreign keys
are used because the app has separate customer and supplier masters; the UI
selects at most one. They use `ON DELETE SET NULL`. Existing fields remain in
place; there is no new party master, data backfill, required selection, accounting
trigger or amount update.

The existing table RLS policies automatically apply to the new columns. The
migration retains the finance policies and restrictive portal membership gates
from migrations 00092 and 00108 and does not add permissive policies. New search,
history and journal assignment actions use the authenticated client and its
portal-aware fetch, not a service-role client. History reads every response page
to avoid truncating the list or sum at Supabase's default 1,000-row limit.

After applying the migration, verify in an authenticated session in each section:

1. Save an expense without selecting a party; select and clear a party on another.
2. Select a customer and supplier with activity in Party search; compare the
   displayed rows and sum with the corresponding source documents.
3. Search for a master with no activity and confirm the empty state.
4. Filter the payment calendar by party and direction, then restore All parties.
5. Confirm a section-only login cannot read or update the other section's rows.

## Files changed for this feature

New:

- `supabase/migrations/00110_finance_parties.sql`
- `src/lib/finance-party.ts`
- `src/actions/finance-parties.ts`
- `src/components/finance/party-picker.tsx`
- `src/components/finance/party-finance-explorer.tsx`
- `src/components/finance/journal-party-editor.tsx`
- `tests/finance-party.test.ts`
- `docs/finance-parties.md`

Updated:

- `src/actions/credit-notes.ts`
- `src/actions/expenses.ts`
- `src/actions/upcoming-payments.ts`
- `src/app/(dashboard)/finance/page.tsx`
- `src/app/(dashboard)/finance/upcoming/page.tsx`
- `src/app/(dashboard)/finance/credit-notes/new/page.tsx`
- `src/components/finance/credit-note-form.tsx`
- `src/components/finance/expense-form.tsx`
- `src/components/finance/finance-import-workspace.tsx`
- `src/components/finance/invoice-form.tsx`
- `src/components/finance/journal-entries-table.tsx`
- `src/components/finance/purchase-invoice-form.tsx`
- `src/components/finance/upcoming-payments.tsx`
- `src/lib/supabase/types.ts`
- `src/lib/validators/credit-notes.ts`
- `src/lib/validators/expenses.ts`
- `src/lib/validators/finance-import.ts`

The sidebar edit already present in this workspace belongs to the earlier logo
fix and is not part of this finance feature. Other pre-existing local changes
were left untouched.

## Verification

- 96 unit tests pass, including seven party-specific tests.
- TypeScript and the production webpack build pass.
- Targeted ESLint reports no errors; existing React Hook Form/legacy warnings
  remain in the touched forms.
- Live database migration/RLS execution and authenticated browser checks were
  not performed. The build emitted existing database-fetch warnings under the
  restricted network environment, but completed successfully.
