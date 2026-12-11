# QA report 10 Dec 2026 — fix tracking (updated 11 Dec 2026, branch `qa/2026-12-10-batch-3`)

The release rule is: fixed = browser behaviour AND database behaviour verified. A partial signed-in staging
browser session verified findings 4, 5, 14 and 20 as described below; the full browser checklist remains open.

## Environments
- Production Supabase `bdskmkfubdmmzvntzzgu` (Kanrad ERP) — untouched since migration 00094. **No migration from this branch has been applied to it.**
- QA Supabase `ntdalkznmbslsckaqzvr` (Kanrad ERP Staging) — exists (the earlier "no staging" statement is obsolete). Complete history 00001–00101 applied from an empty database. Staging also needed the `cooker` schema added to the exposed API schemas (dashboard/Management API setting, not a migration) — a production setting that was missing there.
- Local runs against staging only: `.env.staging` (gitignored). E2E scripts refuse the production ref.
- Vercel Preview → staging, Production → production (set by the owner). Code now fails closed: `EXPECTED_SUPABASE_PROJECT_REF` (set per Vercel scope) makes any other project throw; `/api/health/config` reports the project ref, Vercel env and whether external services are blocked.
- Preview-safe third parties: `EXTERNAL_SERVICES` gate (`src/lib/external-services.ts`). On a Vercel **Preview** deployment Resend, Gemini, Sarvam and the metals API are not called (no keys are read) unless `EXTERNAL_SERVICES=on` is set for that scope. Production is unchanged.

## Migrations drafted on this branch (STAGING ONLY — not applied to production)
| # | Purpose |
|---|---|
| 00095 | Idempotent catch-up for objects production has but the repo history never created (`stock_batches`, `material_price_history`, RLS on `public.market_news`). No-op on production. |
| 00096 | Invoice reversal: `reversed_at/by/reason`, `reverse_invoice()`, `can_reverse_invoice()`, immutability trigger, journal mirror entry, `reverse_invoice` permission. |
| 00097 | Allow the `reversed` audit action. |
| 00098 | `request_dedupe`: `status` (in_progress / completed / failed), stored result, record type + id. |
| 00099 | Dispatch reversal: `dispatch_reversals`, `reverse_order_dispatch()`, `can_reverse_dispatch()`, history guards, `reverse_dispatch` permission. |
| 00100 | `reverse_dispatch()` for a single dispatch row (stock dispatched without an order). |
| 00103 | `create_invoice_atomic()` / `create_payment_atomic()`: invoice+items / payment + idempotency claim + stored result in ONE transaction (no crash window); invoice row locked so racing payments cannot overpay. |
| 00102 | Payable (purchase bill) reversal, **Option 1 (accounting only, approved)**: `reverse_purchase_invoice()` (reason, permission `reverse_payable`, admin by default, payments first, journal mirror entry, immutable afterwards), `can_reverse_payable()`, `purchase_bill_stock_info()` for the UI warning. Physical stock is never touched; Option 2 (reverse bill-created stock) deferred — FIFO/costing rules not settled. |
| 00104 | Material deactivation rules (finding 5, approved rule): blocked by open POs **and by active BOMs** (names them), stock-on-hand warning, `deactivate_material()` / `reactivate_material()` (reason, `inventory` permission or admin, who/when/why stored), enforced by a trigger so no path bypasses it. |
| 00106 | Serialises PO / order / shipment / credit-note number generation with an advisory lock. **New bug found by the e2e rerun:** these numbers were `COUNT(*)+1`, so simultaneous creates collided on the unique number and one failed (10 simultaneous inserts: only 4–7 succeeded). Pre-existing; not introduced by this branch. After the fix 10 of 10 succeed in both portals. Invoice numbers were not affected. |
| 00105 | `log_production_atomic()` (finding 4): the whole daily-production write in one transaction. Staging only; equivalence-tested against the previous logic. |
| 00101 | Idempotent catch-up: Cooker purchase-order approval columns that production has but a rebuilt database lacked (it made every Cooker order page fail with "column approval_status does not exist" on staging). No-op on production. |
| 00107 | Pins `public.handle_new_auth_user()` to the `pg_catalog` search path. **Applied to staging and verified (18/18 security checks); not applied to production.** |

## Test evidence (all on staging, both portals unless stated)
| Suite | Result |
|---|---|
| typecheck / lint / unit | 0 errors / 0 errors (78 pre-existing warnings) / 79 of 79 |
| `tests/db` (Cooker RLS, portal isolation) | 13 of 13 |
| `tests/staging/post_migration_checks.py` (RLS on every table, SECURITY DEFINER search_path, anon/PUBLIC cannot execute new functions, cooker membership policy on every table) | 17 of 17 after 00100 |
| `tests/staging/post_migration_checks.py` after 00107 (includes the auth signup trigger search path) | 18 of 18 |
| `tests/staging/invoice_reversal.py` | 43 of 43 |
| `tests/staging/dispatch_reversal.py` | 65 of 65 |
| `tests/staging/payable_reversal.py` | 46 of 46 |
| `tests/staging/material_deactivation.py` | 34 of 34 |
| `tests/staging/production_atomic.py` (new function vs the previous logic: stock, FIFO batches, ledger, order status, warehouse; shortage, costing gate, parallel race, double submit, anon, cross-portal) | 49 of 49 |
| `npm run build` with staging env | PASS |
| `tests/staging/number_race.py` (10 concurrent creates of PO / order / shipment, both portals) | before 00106: FAIL (4–7 of 10); after: 6 of 6 |
| `tests/e2e/duplicate-submit.sh` after 00102–00106 | PASS (26 checks; one intermittent Cookers failure was the number race above) |
| `tests/e2e/dashboard-isolation.sh` | PASS |
| Earlier staging suites re-run after 00106 | invoice 43/43, dispatch 65/65, atomic creates 36/36, payable 46/46, deactivation 34/34, post-migration 17/17 |
| `tests/e2e/duplicate-submit.sh` (real server action, incl. crash/stale-claim recovery) | PASS |
| `tests/e2e/dashboard-isolation.sh` | PASS |
| Browser checklist | **NOT RUN** |

`public.handle_new_auth_user` was the remaining SECURITY DEFINER function without a pinned search path. Migration 00107 fixed it on staging; the post-migration scan now reports none.

## Status by finding
Legend: **Staging-verified** = database/server behaviour proven by the tests above; **Code only** = changed + typechecked/unit-tested, no workflow evidence yet; **Needs browser** = cannot be judged without a browser.

| # | Finding | Status | What was done / evidence | Still needed |
|---|---|---|---|---|
| 1 | Duplicate record after Save | Staging-verified (server) | Per-submission request IDs; `request_dedupe` now records in_progress/completed/failed + created record. Completed retry returns the same record; in-progress retry says "still being saved"; failed retry runs again; stale claim recoverable; two intentional identical entries both saved; same ID in two portals → one each | Browser double-click check; pending-state buttons |
| 2 | Add Stock no confirmation | Needs browser | Source already has a "Add this stock?" confirmation dialog and a success toast; not reproduced from code | Browser; exact screen if it still fails |
| 3 | Item Master stale | Code only | Every material mutation revalidates the `materials` tag; user create/role/delete did not refresh worker caches (fixed). Item Master table keeps no copy of its rows | Browser reproduction on staging |
| 4 | Production slow / no progress | **Verified on staging (browser + database), with limits** | Single-transaction save (00105). Browser, Houseware: save ≈1.4 s, edit-down ≈1.6 s; Cookers edit-down ≈1.1 s (first-save stopwatch unreliable). Quantities: 5 pcs → 190 / 197.25 kg; 400 pcs refused with exact shortages and nothing changed; edit to 4 pcs → 192 / 197.8 kg. Database re-check (read-only): stock = FIFO batches = ledger in both portals; ledger −8.00 / −2.20 = 4 pcs × 2 and × 0.55. DB-suite: identical to previous logic (49/49). The reported 15–20 s is not reproduced on staging (network distance from Vercel not measurable here). | Time a save on the Preview from the owner's real location; FIFO order/ledger only DB-verified |
| 5 | Referenced material deactivation | **Verified on staging (browser + database), with limits** | Browser, both portals: open-PO and active-BOM blockers name the PO / product; stock warning shows 40 kg ≈ ₹1,000; deactivate with reason → Inactive materials (reason shown) → reactivate with reason. Database: all test materials active again, stock intact; rules enforced by trigger (34/34). | Worker-role restriction checked only in DB suite, not in browser |
| 6 | Dispatched orders cannot be cancelled | Staging-verified (DB) | `reverse_order_dispatch` + order-page "Reverse dispatch" dialog (reason required, permission-checked). After reversal the order returns to Completed so Cancel works | Browser |
| 7 | Customer delete silent | Verified earlier on production ZQA fixtures; not re-run on staging | | Re-run on staging |
| 8 | Date shift 00:00–05:30 IST | Unit-verified | IST helpers; unit tests across zones | Browser midnight check |
| 9 | Money precision | Unit-verified | `formatCurrency` shows paise | Browser |
| 10 | Invoice adds 18% GST silently | Staging-verified (DB rounding) / Code | GST is now a visible field on both order forms (18/12/5/28/0 exempt) with an explanation; edited orders keep their saved rate. Invoices already snapshot `tax_rate` and compute tax/total with exact decimal rounding (checked: 0.25@18%=0.05, 425.30@5%=21.27, 0% exempt). **No GST migration is needed.** | Decision on rate/exclusive pricing (below); browser |
| 11 | Cooker category dropdown empty | Code only | Empty dropdown now shows an inline "Add category" (`createCategory`, admin-only, duplicate-safe) in 3 forms | Browser |
| 12 | Optional invoice number required | Not reproduced | Unchanged | Exact failing screen |
| 13 | Missing costing blocks production silently | Code only | "Confirm Order" is now visible but disabled with the reason, instead of disappearing | Browser |
| 14 | Invalid supplier email silent | **Browser-verified (both portals)** | `noValidate` + visible message; entering `abc@` shows inline "Invalid email" and creates nothing (Codex, signed-in Preview, 11 Dec) | — |
| 15 | Icon-only buttons unnamed | Code + unit test | Audit found 9 unnamed icon buttons (month nav ×2, task menu, PO menu, payment menu, date clear ×2, chat stop/mic, customers actions); all named; `tests/a11y-icon-buttons.test.ts` fails on any new unnamed icon button | Screen-reader/keyboard check |
| 16 | "1 item, 0 units" | Unit-verified | `pluralize` | Browser |
| 17 | Cooker dashboard shows Houseware numbers | Staging-verified | Dashboard isolation e2e PASS; per-portal AI caches unit-tested | Browser; Gemini not called (credits deferred) |
| 18 | Market Intel aluminium "depleted" | Not reproduced | The word does not exist anywhere in the source | Screenshot of the screen |
| 19 | Supplier deletable with open payable | Block verified earlier on production ZQA fixtures | | Re-run on staging |
| 20 | Wrong payable cannot be reversed | **Verified on staging (browser + database), with limits** | Option 1 (accounting only). Browser, both portals: required reason, 40-unit stock warning, reversal shows Cancelled + reason + stock-unchanged banner, linked stock stays 40 kg, bill leaves Payables, extra `purchase_invoice_reversal` journal entry; paid bill has no Reverse button; draft shows Cancel. Database re-check: reversal entries balance and mirror the originals (₹1,180 per bill), reversed bills immutable (46/46). | Worker/finance permission and payment-then-reverse path checked only in DB suite; PB1 Payables disappearance not re-checked |
| 21 | Attendance stale | Code only | Attendance rows are not cached; worker cache now refreshes on user changes | Browser |
| 22 | Worker list stale | Code only | Same | Browser |
| 23–26 | Add User, PO creation, leave requests | Verified earlier on production ZQA fixtures | PO creation e2e re-ran on staging in both portals (inside duplicate-submit) | Re-run Add User/leave on staging |
| 27 | Return "Loss" | Not reproduced (hardened) | | — |
| 28 | Share Portal does nothing | Code only | Native share on phones, clipboard otherwise, always a toast, and a copy-by-hand prompt if the clipboard is blocked | Browser |
| 29 | Export buttons do nothing | Code + unit test | Downloads now attach the link to the page and delay revoking the file URL (Safari/Firefox dropped them); proper CSV quoting (quotes were backslash-escaped, so Excel broke); formula-injection guard; success/failure toasts | Browser (Chrome, Safari, mobile) |
| 30 | Order from Photo model | Deferred by owner | Not touched; no credits spent | |
| 31 | Inconsistent dropdowns | Code only | New `NativeSelect` styled like the app dropdown (same height, radius, border, focus ring) now used by all 6 native selects (Add Stock, scan-bill, expense filter, reports ×2, payroll dialog, GST field); 39 files use the Radix Select | Browser |
| 32 | Cooker customers Actions column | Code only | View/Edit actions column (both portals share the page) | Browser |
| 33 | Role matrix not editable | Not reproduced | The matrix is editable (click a cell, admin only). Cells had no accessible names — labelled, `aria-pressed` added; `reverse_invoice` / `reverse_dispatch` rows added so administrators can grant them | Browser |
| 34 | Payroll without confirmation | Code only | Month/year chooser, read-only Preview table (who, days, OT, deductions, bonus, est. net, already-generated count), explicit Confirm; future/current month refused; existing records skipped | Browser; staging action run |
| 35 | Payroll Role shows permissions | Verified earlier | | — |
| 36 | GSTIN/address | Code only | Organisation settings now validate GSTIN/PIN/email/phone with plain messages and are admin-only (any signed-in user could previously overwrite them). The values themselves are owner configuration | Owner to enter GSTIN/address |
| 37 | Office GPS | **Requires owner on-site confirmation** | Set 3 Dec from a Maps pin (12.8154086, 77.6653965, 150 m). Gate maths unit-checked 12 Dec. Staging API test `tests/staging/geotag.py` (12 Dec, both portals, 18/18): worker passes on the pin and at 149 m; refused at 200 m (outside) and at accuracy over 300 m (weak signal) or with no reading; admin passes from 5 km; blocked attempts audited; gate off at 0,0; staging settings restored. This covers the server logic, not a browser or a real phone. Browser checks G1, G8–G10 (checklist) not yet run. | Browser G1–G10, then owner on site with a real phone |
| 38 | Bill scan cannot tell which side is Kanrad | Unit-verified | Direction now decided by GSTIN (Settings) before name matching; both-sides-us/unknown still makes the user choose. Gemini not called | Browser with a real bill (uses AI credits) |

## Counts (38 findings)
- Staging-verified (database/server workflow): 1, 6, 10 (rounding), 17 → **4**
- Verified earlier (production ZQA fixtures or unit tests); staging re-run still to do: 7, 8, 9, 16, 19, 23, 24, 25, 26, 35 → **10**
- Code only, needs browser: 2, 3, 11, 13, 15, 21, 22, 28, 29, 31, 32, 34, 36, 38 → **14**
- Browser-verified (form validation, both portals): 14 → **1**
- Verified on staging in the browser AND the database, with the limits stated in each row: 4, 5, 20 → **3**
- Not reproduced from source: 12, 18, 27, 33 → **4**
- Deferred / owner action: 30, 37 → **2**
- **Meet the browser + database rule on staging (limits in each row): 4, 5, 20.** 14 passes in the browser (no database element). Nothing is released or merged; the full checklist is NOT complete (findings 10 and 17 are only partly browser-checked).
- Total: 4 + 10 + 14 + 3 + 1 + 4 + 2 = 38.

## Decisions needed (recommendation first)
1. **Payment-before-reversal (invoices, dispatches).** Built: an invoice with payments cannot be reversed; reverse the payments first (blocker is named). *Recommended — keep.* Alternative: one atomic "reverse invoice and its payments".
2. **Who may reverse.** Built: administrators, plus any role granted `reverse_invoice` / `reverse_dispatch` in the role matrix (admin-only by default). *Recommended — grant to Finance roles only after review.*
3. **Dispatch with a shipment or invoice.** Built: blocked until the invoice is reversed / the shipment removed. *Recommended — keep.*
4. **Material deactivation (5).** DECIDED and built: block on open POs and active BOMs, warn on stock.
5. **GST pricing (10).** Built per your earlier decision: item prices are before GST, default 18%, 0% = exempt, rate snapshot on the invoice. Confirm that is how prices are quoted to customers.
6. **Payables reversal (20).** DECIDED Option 1 and built. Option 2 (reverse bill-created stock) deferred.
7. **Production release.** 00095–00107 must be applied to production in order, after approval, with `EXPECTED_SUPABASE_PROJECT_REF` set in both Vercel scopes. Migration 00107 has passed staging verification.

## Upgrade from the 00094 database (done on staging)
`scripts/staging/upgrade_from_00094.py --yes` wipes STAGING (never production), rebuilds it to the production level (00001–00094 + PO approval), loads legacy-shaped data (invoices, a payment, an old-format `request_dedupe` row, profiles), applies 00095→00103 and compares: invoice, payment, dedupe and profile counts and amounts identical before/after; the legacy dedupe row became `completed`. After the upgrade: post-migration checks 17/17, `tests/db` 13/13, invoice reversal 43/43, dispatch reversal 65/65, atomic creates 36/36.

## Idempotency — update
Invoice and payment creation now run through 00103 (single transaction, claim + record + stored result). Tested in both portals: 8 concurrent identical requests → one record; retry returns the same record; an error after the invoice insert rolls back the invoice AND the claim (retry then succeeds once); racing payments cannot overpay; another user's or another action's key is refused; same key in both portals → one per portal (36 checks). The other 10 protected creates (orders, POs, expenses, rejections, credit notes, purchase bills/payments, stock transactions, bill-scan confirms) still use the three-step path described below.

## Idempotency — what is atomic and what is not (remaining three-step actions)
The 10 protected create actions other than invoices/payments still do **claim → write → mark completed** as three round trips (PostgREST has no multi-statement transaction).
- Crash after claim, before the write: row stays `in_progress`; retries get "still being saved" until 120 s pass, then the next retry runs the write (nothing was written, so no duplicate).
- Crash after the write committed, before "completed" is stored: same recovery path would write again (a possible duplicate, never a false "saved"). The remedy is a database function doing claim + write + completion in one transaction; intended next for invoice and payment creation. Not yet done.
- The reversals (invoice, dispatch) ARE single database transactions.

## "Supabase only" — what leaves Kanrad's Supabase projects
| Integration | What it receives | Notes |
|---|---|---|
| Supabase (production + staging) | All ERP data, files (per-portal storage buckets), logins | Kanrad-owned |
| Vercel | The app, request/response logs, env vars (incl. service-role keys as Secrets) | Hosting; logs may contain URLs and error text |
| Gemini (Google) | Bill / order-photo images and extracted text; AI insight prompts (aggregated business figures, product/customer names) | Only when AI features are used; blocked on Preview |
| Sarvam | Voice recordings and chat text for voice/AI assistant | Blocked on Preview |
| Resend | Recipient email, subject and body (PO emails, notifications, PDFs) | Blocked on Preview |
| Metals price API | Nothing about Kanrad (price lookup only) | Blocked on Preview |
Not all business data stays solely in Supabase. No integration was disabled or changed on production.

## Staging fixtures for the browser checklist
`python3 tests/staging/seed_zqa.py` seeds (idempotent, both portals): customer/supplier, two materials (one below minimum), a taxable 18% and an exempt 0% order, an unpaid and a paid invoice (with payment), a dispatch that reduced stock (with its invoice), a dispatched order that moved no stock, and a dispatched order with a recorded shipment (reversal must be blocked). `--wipe` removes them. Seeded on staging on 11 Dec.

## Remaining production-vs-repo drift (read-only comparison of every table/column/policy)
Tables and columns now match production exactly except what this branch adds. 32 `cooker` policy rows differ only by name (production `allow all …` vs repo `…_authenticated` / `…_finance_admin`); the restrictive membership policy gates both. Recommend a reviewed reconciliation migration before the next production release.

## QA test remnants (ZQA)
Staging: workflow tests create and delete their own `ZQA…` rows; three staging-only logins exist (`zqa.admin@`, `zqa.finance@` (an inventory-manager role), `zqa.worker@` at `example.invalid`) — created without invitation email. Production: QA login `zzqa.test@example.com` still exists in Auth and was **not** touched; a reviewed dry-run + cleanup script is still to be written.


## Browser checklist — status
Partially run on the signed-in staging Preview (findings 4, 5, 14 and 20; see evidence below). The rest of `docs/QA-BROWSER-CHECKLIST.md` remains pending. The isolation gate passed, with the Network-host limitation recorded below.

## Browser evidence — staging Preview (11 Dec 2026, partial; recorded from the signed-in Safari run; full results in `docs/QA-BROWSER-CHECKLIST.md`)
**Isolation gate: PASS (read in signed-in Safari on the PR #2 alias and the immutable deployment URL).** `/api/health/config` → `supabaseProjectRef: ntdalkznmbslsckaqzvr`, `vercelEnv: preview`, `expectedRefConfigured: true`, `externalServices: blocked`. QA admin signed in on the deployed Preview (dashboard greeted ZQA); Settings → Database shows the staging ref. No production writes.

Limit, stated plainly: Safari's Network tab showed only same-origin Preview requests, so the browser never talks to Supabase directly; it does **not** by itself prove where the *server* sends data after a save. The server-side destination is proven by (a) the health endpoint reporting the staging ref with the fail-closed pin now enforced, and (b) the staging-only e2e/DB runs. A HAR was not exported. Treat "Network host gate" as **partial**.

Browser results so far (none of these marks a finding fixed yet):
| Finding | Browser result |
|---|---|
| 14 invalid supplier email | Pass in both portals (inline "Invalid email", nothing created) |
| 10 GST default | Partial pass: Cookers New Order shows 18% default and "0% — exempt"; persistence to order/invoice not yet tested |
| 17 Cooker dashboard / AI | Partial: shows KHCO-ORD ZQA orders and an explicit "AI service temporarily unavailable" state; refresh/cross-portal comparison not yet done |
| 12 optional invoice number | Partial: Cookers New Purchase Invoice labels "Supplier Invoice No." with no required marker; no bill submitted, so "optional" is not proven end-to-end. Still no exact failing screen — no code change |
| All others | Untested in the browser |

### Browser + database cross-check (11 Dec 2026)
Codex's approved staging write tests (full table in `docs/QA-BROWSER-CHECKLIST.md`) were re-checked against the staging database read-only: production quantities match batches and ledger, reversal journal entries balance, deactivated materials were reactivated with stock intact. "Verified on staging" here means staging only; nothing is released, and the rest of the checklist (about 30 findings) is still untested in the browser.
