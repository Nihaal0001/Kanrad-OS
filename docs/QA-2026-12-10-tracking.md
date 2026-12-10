# QA report 10 Dec 2026 — fix tracking

Baseline (HEAD 752635b, migration 00092): typecheck 0 errors, eslint 0 errors / 76 warnings, unit 47/47, database 13/13, build OK.
No disposable database exists (Docker is not installed and there is a single Supabase project), so migrations here are
self-testing (each runs a rolled-back test inside the migration) and were applied once to the live Kanrad ERP project.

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
| 7 | Customer delete silent | OPEN | | — |
| 8 | Date shifts 00:00–05:30 IST | OPEN | | — |
| 9 | Money precision | OPEN | | — |
| 10 | Invoice adds 18% GST silently | OPEN | Product decision: tax-inclusive vs exclusive | — |
| 11 | Cooker category dropdown empty | OPEN | Cooker has no categories yet (empty by design) — check empty-state UI | — |
| 12 | Optional invoice number required | OPEN | | — |
| 13 | Production blocked by missing costing | OPEN | | — |
| 14 | Invalid supplier email silent | OPEN | | — |
| 15 | Icon-only delete unlabeled | OPEN | | — |
| 16 | Warehouse "1 item, 0 units" | OPEN | | — |
| 17 | Cooker dashboard shows Houseware numbers | OPEN | Must verify first: portal isolation was tested for data, dashboard cards not | — |
| 18 | Market Intel aluminium "depleted" | OPEN | | — |
| 19 | Supplier deletable with open payable | OPEN | | — |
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
| 34 | Payroll generates without confirmation | OPEN | | — |
| 35 | Payroll Role shows permissions | OPEN | | — |
| 36 | Missing GSTIN/address | OPEN | Likely configuration | — |
| 37 | Office GPS may be wrong | CONFIGURATION | Set by the owner on 3 Dec from a Maps pin (12.8154086, 77.6653965, 150 m) — confirm on site | — |
| 38 | Bill scan cannot tell which side is Kanrad | OPEN | | — |

## QA test remnants (ZQA)
Not touched. A QA login `zzqa.test@example.com` still exists in Supabase Auth. A reviewed dry-run + cleanup script is still to be written.
