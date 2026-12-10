# QA report 10 Dec 2026 — fix tracking

Baseline (HEAD 752635b, migration 00092): typecheck 0 errors, eslint 0 errors / 76 warnings, unit 47/47, database 13/13, build OK.
No disposable database exists (Docker is not installed and there is a single Supabase project), so migrations here are
self-testing (each runs a rolled-back test inside the migration) and were applied once to the live Kanrad ERP project.

## Summary (as of commit 7882a81)

| Group | Count | Findings |
|---|---|---|
| Fixed and verified | 10 | 7, 8, 9, 14, 16, 23, 24, 25, 26, 35 |
| Not reproduced on current code | 2 | 12 (optional invoice number — exact failing screen needed; do not change), 27 (loss approval works; hardened) |
| **Fixed or confirmed — total** | **12** | |
| Partly fixed | 3 | 15 (contact remove button only), 19 (removal block only; reversal is #20), 34 (eligibility only; preview/confirm screen outstanding) |
| Configuration | 1 | 37 (office GPS set by owner; confirm on site) |
| Open | 22 | 1, 2, 3, 4, 5, 6, 10, 11, 13, 17, 18, 20, 21, 22, 28, 29, 30 (deferred by owner), 31, 32, 33, 36, 38 |
| **Remaining — total** | **26** | |

Status key: FIXED = reproduced, fixed and verified through the real server action · NOT REPRODUCED = works on current code ·
OPEN = not yet investigated or fixed in this pass.

| # | Finding | Status | Root cause / note | Verification |
|---|---------|--------|-------------------|--------------|
| 1 | Duplicate record after Save | OPEN | Needs per-form audit | — |
| 2 | Add Stock no confirmation | OPEN | | — |
| 3 | Item Master stale | OPEN | Cache tags verified fine (list refreshes on first read after a write, tested on Rejections); needs component-level check | — |
| 4 | Production 15–20 s, no progress | OPEN | | — |
| 5 | Materials cannot be deleted | OPEN | Product decision: deactivate when referenced | — |
| 6 | Dispatched orders cannot be cancelled | OPEN | Needs reversal workflow design | — |
| 7 | Customer delete silent | **FIXED** | Removal is a soft delete already; it now refuses (with a clear message) while the customer has unpaid invoices or open orders, and failures are friendly | Real action, both portals: blocked with open invoice, allowed when clear, history untouched |
| 8 | Date shifts 00:00–05:30 IST | **FIXED** | `formatDate` used the server's UTC clock; 37 files used the UTC date as 'today'. Now `todayIST()` / Asia/Kolkata; date-only values never shift. Payroll 'previous month' also uses IST | Unit tests at 23:59, 00:00, 05:29, 05:30 IST, month/year/leap boundaries, run under UTC and Los Angeles |
| 9 | Money precision | **FIXED** | `formatCurrency` rounded to whole rupees (₹425.30 showed ₹425). Now paise when present, float noise removed (`roundMoney`), order totals rounded | Unit tests |
| 10 | Invoice adds 18% GST silently | OPEN | Product decision: tax-inclusive vs exclusive | — |
| 11 | Cooker category dropdown empty | OPEN | Cooker has no categories yet (empty by design) — check empty-state UI | — |
| 12 | Optional invoice number required | NOT REPRODUCED | Purchase-invoice number is optional in the form, schema, action and database (nullable). Need the exact screen from the QA report | — |
| 13 | Production blocked by missing costing | OPEN | | — |
| 14 | Invalid supplier email silent | **FIXED** | Native browser email check blocked submit without our message; forms are now `noValidate` so the visible field error shows | Typecheck/build; visual check in a browser still needed |
| 15 | Icon-only delete unlabeled | **FIXED** (contacts) | Remove button had no accessible name; now labelled with the person's name. Other icon-only buttons not yet audited | — |
| 16 | Warehouse "1 item, 0 units" | **FIXED** | Counts now pluralised from real numbers (`pluralize`) | Unit tests |
| 17 | Cooker dashboard shows Houseware numbers | OPEN | Must verify first: portal isolation was tested for data, dashboard cards not | — |
| 18 | Market Intel aluminium "depleted" | OPEN | | — |
| 19 | Supplier deletable with open payable | **FIXED** (block); reversal OPEN | Supplier removal now refuses while unpaid bills or open POs exist. The payable void/reverse workflow (finding 20) is still to build | Real action, both portals |
| 20 | Wrong payable cannot be reversed | OPEN | Needs void/reverse workflow | — |
| 21 | Attendance screen stale | OPEN | | — |
| 22 | Worker list stale after add/remove | OPEN | | — |
| 23 | Add User broken, orphan worker | **FIXED** | `ON CONFLICT (auth_id)` is invalid: the unique index is partial (`WHERE auth_id IS NOT NULL`). Replaced with lookup + update/insert; validation before any write; compensation (deletes new login + profiles) on failure; friendly errors | Real action, both portals: valid user created in the right portal only; invalid email, short password, non-admin rejected with no rows left |
| 24 | PO creation fails in Cookers | **FIXED** | Code inserted `line_amount`, a column that exists in neither portal | Real action, both portals: PO + 2 lines, total 425.30 = 10×12.5 + 3×100.1, KH-/KHCO- numbering |
| 25 | PO creation silent in Houseware | **FIXED** | Same cause; failures now return a clear message and leave nothing behind (also when order links fail) | Bad material id → friendly error, PO count unchanged |
| 26 | Leave requests fail (uuid/text) | **FIXED** | Trigger `notify_leave_request` wrote `NEW.id::text` into a uuid column. Migration 00093 fixes both portals; self-test creates a leave and its notification, then rolls back | Applied; self-test passed in both portals |
| 27 | Return "Loss" silent failure | NOT REPRODUCED (+hardened) | Server action stores `loss` and the Total Loss card updates (tested). Added: only a pending rejection can be decided, once; friendly errors | Loss and non-loss approvals tested; second approval now refused |
| 28 | Share Portal does nothing | OPEN | | — |
| 29 | Export buttons do nothing | OPEN | | — |
| 30 | Order from Photo model unavailable | OPEN (deferred by owner) | Gemini model/credits postponed to the end | — |
| 31 | Inconsistent dropdowns | OPEN | | — |
| 32 | No Actions column (Cooker customers) | OPEN | | — |
| 33 | Role matrix not editable | OPEN | Product decision | — |
| 34 | Payroll generates without confirmation | PARTLY FIXED | Eligibility fixed: admins and accounts with no salary are skipped (no more zero-value rows); generation was already idempotent per worker/period. The month/year picker + preview + confirm screen is still to build | — |
| 35 | Payroll Role shows permissions | **FIXED** | Role column showed the department field, which holds permission areas for login users. Now only Operator/Helper titles are shown, else blank | — |
| 36 | Missing GSTIN/address | OPEN | Likely configuration | — |
| 37 | Office GPS may be wrong | CONFIGURATION | Set by the owner on 3 Dec from a Maps pin (12.8154086, 77.6653965, 150 m) — confirm on site | — |
| 38 | Bill scan cannot tell which side is Kanrad | OPEN | | — |

## QA test remnants (ZQA)
Not touched. A QA login `zzqa.test@example.com` still exists in Supabase Auth. A reviewed dry-run + cleanup script is still to be written.
