# Usability improvements: heuristics 1–9

No in-app help centre, tutorials or user-facing documentation feature was added (heuristic 10 excluded).
Colours, navigation destinations, financial calculations, reports, permissions and factory access rules
are unchanged. There is no offline mode, offline storage or automatic replay of writes.

## Implemented

1. **Status:** connection/access notices appear only when a check fails; visible tabs recheck every minute.
   Reconnection clears the notice without refreshing away unsaved input. Shared save handling clears
   loading state in `finally`; key forms expose busy state to assistive technology.
2. **Language:** location failures describe device estimates rather than claiming the person is outside.
   Common technical errors are translated into actionable messages.
3. **Control:** key order, product, inventory and finance forms warn before discarding edits via Cancel,
   close, in-app links/router navigation, sign-out and browser unload (where supported). Declining keeps
   the values. Successful saves release the guard. No persistent draft is created.
4. **Consistency:** shared save/error and unsaved-change helpers replace inconsistent handling.
5. **Prevention:** pending request IDs no longer expire after two minutes; payment IDs are scoped to
   their invoice. A failed duplicate-safety claim blocks the write. Stale/transport-uncertain generic
   claims are held for review instead of being replayed. Completed and uncertain claims are retained.
6. **Recognition:** order-sheet quantities and unit prices have persistent, associated field labels.
7. **Efficiency:** existing search, autocomplete and shortcuts remain; users do not have to re-enter
   forms after a transport failure. No additional routine confirmation is added to clean navigation.
8. **Focus:** normal screens gain no permanent connection panel or extra dashboard metrics. New notices
   appear only when relevant. Existing desktop styling and responsive improvements remain.
9. **Recovery:** unexpected saves report "not confirmed", keep the form and recommend checking the
   relevant list. The page-error screen no longer makes an unsupported data-safety promise.

## Safety and limitations

- The generic idempotency wrapper is not a transaction engine or a universal exactly-once guarantee.
  Existing atomic invoice/payment RPC implementations are unchanged. Explicit business/validation errors
  remain retryable; recognised transport errors and exceptions are treated conservatively as uncertain.
- An uncertain save may require administrator review. The application does not silently clear its claim.
- Submission IDs and form values are kept in memory only. After reload/new-tab, check existing records
  before resubmitting an uncertain save. This does not implement the abandoned offline-draft plan.
- The dirty guard covers the integrated forms, not every editor in the ERP. Native same-document browser
  Back/Forward blocking is not guaranteed across browsers; in-app Back/Forward actions are guarded.
  Browser unload prompts depend on browser support and prior interaction.
- The connection check proves the app endpoint is reachable; it is not a guarantee that every database
  operation or external service is healthy. It never authorises factory access or bypasses permissions.
- No database migration, role change, or production data mutation is needed for these code changes.

## Files changed for this work

- `src/lib/save-feedback.ts`, `src/lib/unsaved-changes.ts`
- `src/lib/idempotency-state.ts`, `src/lib/idempotency.ts`, `src/lib/request-id.ts`, `src/lib/utils.ts`
- `src/lib/portal/navigation.ts`, `src/components/portal/link.tsx`
- `src/components/shared/use-unsaved-changes.ts`, `src/components/shared/keep-alive.tsx`
- `src/components/layout/dashboard-shell.tsx`, `src/components/layout/topbar.tsx`
- `src/components/layout/mobile-nav.tsx`, `src/components/layout/mobile-logout.tsx`
- `src/components/orders/create-order-sheet.tsx`, `src/components/orders/order-form.tsx`
- `src/components/products/create-product-sheet.tsx`
- `src/components/inventory/material-form.tsx`, `src/components/inventory/purchase-order-form.tsx`
- `src/components/inventory/stock-adjustment-form.tsx`
- `src/components/finance/payment-form.tsx`, `src/components/finance/purchase-payment-form.tsx`
- `src/components/finance/invoice-form.tsx`, `src/components/finance/purchase-invoice-form.tsx`
- `src/components/finance/expense-form.tsx`, `src/components/finance/expense-category-dialog.tsx`
- `src/components/finance/credit-note-form.tsx`, `src/components/finance/journal-party-editor.tsx`
- `src/components/finance/receivables-list.tsx`, `src/components/finance/payables-list.tsx`
- `src/components/finance/order-costing-calculator.tsx`
- `src/app/error.tsx`, `src/app/location-check/location-check.tsx`
- `tests/save-feedback.test.ts`, `tests/unsaved-changes.test.ts`, `tests/idempotency-wrapper.test.ts`
- `tests/idempotency-state.test.ts`, `tests/request-key.test.ts`
- This internal change record (not an application help feature).

## Validation approach

Unit tests cover save outcomes/busy cleanup, guard registration and discard decisions, request-ID scope,
and the real generic idempotency wrapper with an in-memory database boundary. Browser checks use a
localhost production build with simulated login and read-only data in both portals. Server Action POSTs
are aborted to simulate failed saves; the diagnostic transport also blocks all remote database writes.
Check that declining discard preserves input, failed saves unlock the button without clearing data,
in-app links respect the guard, and offline/online notices recover without resetting the form.
