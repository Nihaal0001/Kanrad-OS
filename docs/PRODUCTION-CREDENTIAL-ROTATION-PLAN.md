# Production credential rotation plan — DRAFT, awaiting approval

Nothing in this plan has been executed. No production setting, key or deployment has been changed.
No secret value appears in this file (names only).

**Trigger:** the contents of `.env.local` appeared in a chat tool log. Treat every value in it as compromised.
`.env.local` points at the PRODUCTION Supabase project (`bdskmkfubdmmzvntzzgu`).

## What is exposed, and what each rotation costs

| Credential (name only) | What it unlocks | How to rotate | Downtime / side effect |
|---|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Full read/write of the production DB, bypassing RLS — **most severe** | See "Supabase keys" below | None if new-style API keys are available; otherwise all users signed out once |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public by design (ships to browsers), but is signed by the same JWT secret | Rotates together with the service key | Same as above |
| `PORTAL_SECRET` | Signs customer-portal links (HMAC of order id): lets an attacker mint a valid link for any order | New secret + short overlap (code change, see below) | Without overlap every link already shared with customers stops working |
| `QR_SECRET` | Signs the 10-second attendance QR codes | Replace value, redeploy | At most ~20 s of invalid QR on screens that auto-refresh. Do it outside shift change |
| `CRON_SECRET` | Authorises all `/api/cron/*` routes and `/api/admin/revalidate` | Replace value, redeploy | None if done between scheduled crons (they run at fixed times, see `vercel.json`) |
| `GEMINI_API_KEY` (listed twice in the file) | Bill scan, order photo, AI insights; billed usage | Create new key, swap, delete old | None (old and new overlap) |
| `SARVAM_API_KEY` | Voice/AI; billed usage | Same | None |
| `RESEND_API_KEY` | Sends email as Kanrad; spoofing and spam risk | Same | None |
| `METALS_API_KEY` | Commodity prices; low risk | Same | None |
| `EMAIL_FROM`, `OWNER_EMAIL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL` | Not secrets | No action | — |

Not in the file, so not assumed exposed: the production database password and any Supabase access token. If either was ever in the same log, add them (DB password reset is also zero-downtime for this app, which uses the REST API, not a direct connection — confirm before relying on that).

## Principle: add new, switch, verify, then revoke old
Every step keeps the old credential valid until the new one is proven in production, so there is no gap. The only exception is Supabase's legacy JWT secret (below), which cannot overlap.

## Supabase keys (the critical one)

**Preferred, zero downtime — only if the project's Settings → API Keys page offers the newer publishable/secret keys:**
1. Create a new secret key and a new publishable key.
2. In Vercel (Production scope) replace `SUPABASE_SERVICE_ROLE_KEY` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` with the new values. Redeploy production.
3. Verify (checks below). Both old and new keys work during this time.
4. Disable the legacy `anon` / `service_role` keys in the dashboard. The exposed keys stop working. User sessions are unaffected.

**Fallback, brief disruption — rotate the project JWT secret (Settings → JWT):** this invalidates both old keys *and every signed-in user's session*. There is no overlap. Do it in the quietest window (late night IST), update both Vercel variables first-thing, redeploy, then everyone signs in again. Expect a few minutes of sign-in failures between the rotation and the redeploy finishing. Because the new keys do not exist until the secret rotates, have the Vercel edit page open and ready.

I need you to tell me which option the dashboard offers; I cannot see it.

## PORTAL_SECRET: needs a small code change to avoid breaking shared links
Today `verifyPortalToken` accepts only one secret. Proposed change (needs your approval, staging first):
- Accept a second variable `PORTAL_SECRET_PREVIOUS` when verifying (generation always uses the new `PORTAL_SECRET`).
- Rotate: set new `PORTAL_SECRET`, put the old value in `PORTAL_SECRET_PREVIOUS`, redeploy. Existing customer links keep working; new links use the new secret.
- After a grace period you choose (suggest 14 days, while you re-share important links), delete `PORTAL_SECRET_PREVIOUS`. **Until then an attacker holding the old secret can still forge links**, so keep the window short. If an order has sensitive data, re-share its link first.
- Alternative with no code change: rotate immediately and accept that every previously shared link breaks.

## Recommended order (each step independent; stop between steps if anything looks wrong)
1. **Pre-checks (no change):** note current Production env var names in Vercel; confirm who can edit them (the project is in the `nihaal-s-projects1234` team, which I cannot reach); confirm a rollback path (old values stay valid until step 7). Take a note of the last good deployment.
2. **Third-party keys** (Gemini, Sarvam, Resend, Metals): create new keys in each provider, set in Vercel Production, redeploy, test one call each, revoke the old keys. Check each provider's usage log for activity you do not recognise since the exposure.
3. **CRON_SECRET:** set new value, redeploy between cron times, trigger one cron by hand to confirm it authenticates.
4. **QR_SECRET:** set new value, redeploy outside shift change, confirm the attendance QR validates.
5. **PORTAL_SECRET:** after the code change is approved, tested on staging and deployed: switch with `PORTAL_SECRET_PREVIOUS` as above.
6. **Supabase keys:** last, because it touches every request. Preferred path if available, fallback otherwise.
7. **Revoke/disable the old Supabase keys** and, after the grace period, `PORTAL_SECRET_PREVIOUS`.
8. **Local files:** replace values in `.env.local` (never print them), remove the duplicate `GEMINI_API_KEY` line, keep `.env*` ignored (already is).

## Verification after each step
- `/api/health/config` on production: correct project ref, `vercelEnv: production`. (Set `EXPECTED_SUPABASE_PROJECT_REF` for Production first so a wrong key fails closed.)
- Sign in as admin; open Dashboard, Orders, Inventory; save one harmless edit that you approve; both portals (Houseware and Cookers).
- A customer portal link opens; the attendance QR validates; one cron responds 200 when called with the new bearer value.
- Email and AI features are checked only with the provider keys you supply.

## After rotation: look for misuse
- Supabase: API and Auth logs for requests with the service key from unfamiliar IPs since the exposure; any unexpected rows in audit logs.
- Resend sending log, Gemini and Sarvam usage dashboards: spikes or unknown callers.
- If misuse is found: tell me before anything else changes.

## Decisions I need from you
1. Does the Supabase dashboard show the new API Keys page (preferred path) or only the legacy JWT keys (fallback)?
2. Approve the `PORTAL_SECRET_PREVIOUS` code change, or accept breaking existing customer links?
3. Maintenance window for steps 4 and 6 (suggest late night IST).
4. Who edits Vercel Production variables (you, or add me access)? I never see or print values.
5. Approval to start step 1 (read-only checks) — nothing else begins until you approve each step.
