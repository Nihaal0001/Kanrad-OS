# Browser checklist — staging Preview, Houseware AND Cookers (record results in the table at the end)

I cannot drive a browser from this environment, so these steps need a person (or a browser-automation tool you give me). Use ONLY `ZQA` data and the staging logins (`zqa.admin@example.invalid`, `zqa.finance@example.invalid` = inventory-manager role, `zqa.worker@example.invalid`; password in the gitignored `.env.staging` as `QA_PASSWORD` — never paste it into screenshots, chat or tickets).

## 0. Isolation gate — do this first; STOP if any item fails
1. Open `<preview>/api/health/config` → expect `"supabaseProjectRef":"ntdalkznmbslsckaqzvr"`, `"vercelEnv":"preview"`, `"expectedRefConfigured":true`, `"externalServices":"blocked"`.
2. Open DevTools → Network, tick "Preserve log", sign in as zqa.admin. Filter `supabase`. Every request host must be `ntdalkznmbslsckaqzvr.supabase.co`. Any other host (especially `bdskmkfubdmmzvntzzgu`) = stop and report.
3. Repeat the filter after opening `/cookers` and after one save in each portal. Export the HAR with cookies/headers removed if you want to share it.
4. Settings page "Database → Project Ref" must show the staging ref.

## 1. Data
Run `python3 tests/staging/seed_zqa.py` first (re-seeds `ZQA-SEED` rows in both portals).

## 2. Steps per finding (do each in Houseware, then in Cookers via `/cookers`)
| # | Steps | Pass when |
|---|---|---|
| 1 | Create a PO/invoice/payment: double-click Save quickly; then create two identical ones deliberately | double-click → one record, button disabled+spinner; two deliberate → two records |
| 2 | Inventory → Add Stock for a ZQA material, confirm | confirmation dialog appears before saving AND a success message/redirect after |
| 3 | Item Master → add a material, then edit one, then deactivate one | list reflects each change without a manual reload |
| 4 | Production → log a day's production on a costed order; time it | "Saving…" shown; note seconds taken (target < 5 s; see proposal C) |
| 5 | Item Master → delete a material that has stock | current behaviour recorded (rule pending your approval) |
| 6 | Open `ZQA-SEED Dispatched with stock movement` → Reverse dispatch with reason | blocked naming its invoice; reverse that invoice first, then reverse dispatch → stock restored once; order Completed; Cancel Order now works |
| 7 | Customers → delete a customer with an unpaid invoice | clear refusal message |
| 8 | Between 00:00 and 05:30 IST (or change device time) create an order/attendance | date shown is the IST date |
| 9 | Create an item at ₹425.30 | shows ₹425.30, not ₹425 |
| 10 | New order → GST field visible (default 18%); set 0% on another; create invoice from each | invoice rate matches the order; 0% shows no GST |
| 11 | Cookers → Add material with no categories | inline "Add category" appears and works |
| 12 | Purchase bill form: leave invoice number empty | record exactly which screen refuses (not reproduced so far) |
| 13 | Order without costing → look at Confirm | button visible, disabled, reason shown |
| 14 | Supplier form: type `abc@` and press Save | visible "valid email" message |
| 15 | Tab through each page; with VoiceOver/keyboard check icon buttons | every icon button announces a name |
| 16 | Warehouse page | "1 item", "0 units" pluralised correctly |
| 17 | Open both dashboards one after the other, refresh both | no Houseware numbers in Cookers or vice versa; AI box (blocked on Preview) shows a clear "not available" state |
| 18 | Market Intel → aluminium row/card | note any "depleted" wording and where (screenshot) |
| 19 | Suppliers → delete one with an unpaid bill | refusal message |
| 20 | Payables → try to reverse a bill | pending approval of proposal A |
| 21 | HR → Attendance: mark a worker, then Mark all present | counts update immediately, no reload |
| 22 | HR → add workers, then remove one | list updates immediately on both Attendance and Payroll |
| 23 | Users → add a user (use a `@example.invalid` address) | user appears, correct portal only |
| 24/25 | Purchase order → create with 2 lines | saved, total correct, number KH-/KHCO- |
| 26 | HR → Leaves → new leave request | saved and visible; notification created |
| 27 | Rejections → approve one as Loss | Total Loss card updates; second approval refused |
| 28 | Order detail → Share Portal | toast "Portal link copied" (or share sheet on phone); paste to confirm link opens the portal |
| 29 | Each page with Export (CSV and Excel) in Chrome, Safari, phone | file downloads; opens in Excel with correct quotes |
| 30 | Order from Photo | NOT TESTED — deferred, needs API credits |
| 31 | Open Add Stock, Payroll dialog, Reports, Expenses filter | all dropdowns look and behave alike |
| 32 | Cookers → Customers | Actions column with View/Edit |
| 33 | Users → role matrix (as admin) | cells toggle; screen reader announces "granted / not granted"; `Action: reverse an invoice/dispatch` rows present |
| 34 | HR → Payroll → Generate Payroll | month/year chooser, Preview table, Confirm; future month refused; second run skips existing |
| 35 | Payroll list | Role column shows Operator/Helper or blank, never permission names |
| 36 | Settings → Organisation: bad GSTIN `123`, PIN `12` | plain error; valid values save; non-admin cannot save |
| 37 | On site at the factory with the owner | requires owner on-site confirmation |
| 38 | Scan Bill with a bill addressed to Kanrad | side detected by GSTIN; needs Gemini key — NOT TESTED until keys are provided |
| R1 | Invoice detail (unpaid) → Reverse invoice with reason | status Cancelled, banner with reason; not in receivables/revenue |
| R2 | Invoice with a payment | Reverse button absent; API refuses with "reverse the payments first" |

## 3. Results table (copy per portal)
| # | Houseware | Cookers | Evidence (screenshot name / HAR line) | Notes |
|---|---|---|---|---|


## Added after the approved decisions (run on both portals)
- **20 Reverse purchase bill** (Finance → Purchases → a received bill): "Reverse bill" visible to admin only; dialog needs a 5+ character reason; if the bill's PO received stock an amber warning says the stock is NOT removed; bill with payments → no button / refused; after reversal the page shows the banner, bill leaves Payables, Journal shows an extra reversal entry, Inventory quantities unchanged; draft bills still show Cancel.
- **5 Deactivate material** (Inventory and Item Master): dialog loads checks; open PO → red block naming the PO; active BOM → red block listing products; stock on hand → amber warning with quantity/value; reason required; Item Master → "Inactive materials" → Reactivate with reason; worker role cannot deactivate.
- **4 Production save**: log production for an order with a BOM; note seconds to "saved"; compare Inventory quantities before/after (consumed = pieces × per-piece incl. wastage); edit the day's log down → material returns; over-stock → clear shortage message and nothing changes.

## Browser run — 11 Dec 2026 (partial, staging Preview)

Preview: `kanradoperatingsystem-h4x1i92bk-nihaal-s-projects1234.vercel.app` (deployment `4LT1JGhi8zt8T3a8a93nUtiCD2T5`). No production writes.

| Check | Result | Evidence / limit |
|---|---|---|
| Isolation health gate | Pass | `/api/health/config` returned staging ref `ntdalkznmbslsckaqzvr`, `vercelEnv: preview`, `expectedRefConfigured: true`, `externalServices: blocked` on both the immutable deployment URL and PR #2's `kanradoperatingsystem-git-qa-2026-6e8f91-nihaal-s-projects1234.vercel.app` alias in signed-in Safari. |
| QA admin sign-in | Pass | Signed in to deployed Preview; dashboard greeted `ZQA`. Earlier automated 401s were caused by an empty password submission, not an account failure. |
| Settings project ref | Pass | Settings → Database showed `ntdalkznmbslsckaqzvr`. |
| Network host gate | Partial | Safari Network showed only same-origin Preview requests during sign-in; no direct Supabase requests appeared. This does not prove the server-side destination after a save, so step 0.3 remains open. No HAR was exported. |
| Cooker dashboard / AI state (#17) | Partial pass | `/cookers` showed `KHCO-ORD` ZQA orders and an explicit `AI service temporarily unavailable` state. No refresh/cross-portal data comparison yet. |
| Order GST (#10) | Partial pass | Cookers New Order showed default 18% and choices including `0% — exempt / no GST`. Order/invoice persistence not tested. |
| Purchase bill invoice number (#12) | Partial | Cookers New Purchase Invoice displayed `Supplier Invoice No.` without a required marker. No bill was submitted. |
| Supplier invalid email (#14) | Pass (form validation) | In both portals, entering `abc@` and pressing Create Supplier showed inline `Invalid email`; no supplier was created. |

All other checklist entries remain untested in the browser. This run is not a release sign-off.

## Seeded fixtures for findings 4, 5, 20 (both portals; staging only)
Run in this order: `python3 tests/staging/seed_zqa.py` (wipes `ZQA-SEED*` rows) **then** `python3 tests/staging/seed_zqa_features.py`. Remove with `--wipe` on each. All names start `ZQA-SEED-F`.

| Finding | Fixture | Expected in the browser |
|---|---|---|
| 20 | Purchase bill `…PB1-received-no-stock` | Reverse bill works; no stock warning |
| 20 | `…PB2-received-added-stock` (PO received 40 kg) | Amber warning "stock … not removed"; Inventory unchanged afterwards |
| 20 | `…PB3-has-payment` (₹300 paid) | No Reverse button; reverse its payment first |
| 20 | `…PB4-draft` | Shows Cancel, not Reverse |
| 5 | `ZQA-SEED-F-FREE` | Deactivates after a reason; appears under Item Master → Inactive materials; Reactivate works |
| 5 | `ZQA-SEED-F-STOCK` (40 kg) | Amber stock warning, still allowed |
| 5 | `ZQA-SEED-F-OPENPO` | Blocked, names `ZQA-SEED-F-PO-OPEN-…` |
| 5 | `ZQA-SEED-F-INBOM` | Blocked, lists "ZQA-SEED-F BOM product" |
| 4 | Order `ZQA-SEED-F Production order` (60 pcs, costing done) | Log production: time the save; material 1 uses 2 kg/pc, material 2 uses 0.55 kg/pc (0.5 + 10% wastage); batches drain oldest first; log 400 pcs → clear shortage message, nothing changes |

Record the result and time for each, plus any console errors.
