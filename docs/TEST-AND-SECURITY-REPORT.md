# CoachPilot V0.7 · Testing and security report

Date: 2026-12-10 · Supabase project `coachpilot-ai` (`ybxhlhyxcueuzxvvvvil`) · All test accounts and records were fictional and were rolled back.

## 1. Source audit of V0.6 (`CoachPilot_V06_Client_Test.html`)

| Finding | Severity | Resolution |
|---|---|---|
| 10 real client records hardcoded (names, phones, emails, home address, birthdays, body metrics, medical conditions, payments, one minor) | Critical | Not carried over. V0.7 contains no client data; all data lives in Supabase behind login + RLS. The V0.6 file must never be published. |
| `localStorage.setItem` outside try/catch at startup | High | Crashes in sandboxed previews (ChatGPT/Claude preview), so the page goes blank. V0.7 doesn't use localStorage for data. |
| Uses `confirm()` dialogs | Medium | Blocked in previews/iframes. V0.7 uses in-page dialogs. |
| No authentication; Apps Script sync stub with “coach key” stored in browser | High | Replaced by Supabase Auth + RLS. |
| Client-specific code (`selected==='fa3'`) | Low | Removed. |

## 2. Database security tests (run as real Postgres roles with impersonated users)

| Test | Expected | Result |
|---|---|---|
| Coach B reads Coach A clients / private notes / sessions / credits / programs / audit log / workspace | 0 rows | **0 · PASS** (all 7) |
| Coach B updates or deletes Coach A records | 0 rows | **0 · PASS** |
| Coach B inserts a client into Coach A workspace | Denied | **Denied by RLS · PASS** |
| Coach B books a session for Coach A’s client via own workspace | Denied | **Denied by trigger · PASS** |
| Coach B revokes Coach A’s client | Denied | **Denied · PASS** |
| Invited client signs up → account linked | active | **active · PASS** |
| Client sees own record / approved program only / own credits | 1 / 1 / 8 | **PASS** |
| Client sees coach-only health notes or audit log | 0 | **0 · PASS** |
| Client logs own sets, confirms own attendance | allowed | **PASS** |
| Client changes session status / gives self credits / approves draft | denied | **PASS** |
| Revoked client sees sessions / programs | 0 | **0 · PASS** |
| Anonymous (no login) reads clients | denied | **permission denied · PASS** |
| Credit trigger: done −1, cancel +1, no-show −1 | 9 → 10 → 8 | **PASS** |

Supabase security advisor: only notices for the 3 intentional RPCs (`cp_create_workspace`, `cp_client_confirm`, `cp_revoke_client`), each of which checks the caller. RLS helper functions were moved out of the public API to the `cp_private` schema.

## 2b. Fixes after live testing (V0.7.2)

| Issue | Fix |
|---|---|
| Invite opened in Messenger: password save failed (“Auth session missing”) | Storage fallback for in-app browsers; tokens kept to restore the session; cache-busting so phones load the new version |
| Reset-password emails never reach clients (free Supabase email only sends to the project team) | Coach can set a client’s temporary password from the client page; clients told to ask their coach |
| Account-takeover risk: a coach could add someone else’s email as a client and get a login link or set its password | Edge Function only acts on a new account or one already linked to that same client, never on coaches or other workspaces’ clients; `user_id` / `access_status` can no longer be changed by coaches (column privileges, verified: DENIED); changing a client email unlinks the old login |

## 3. App tests (headless Chrome, iPhone-size 390×844 and desktop 1280×860)

Run against an in-memory stand-in for Supabase, because this build environment can't reach supabase.co. Result: **no JavaScript errors** across the full flow: sign in → create workspace → add client → add 12 credits → create invite link → generate program → edit and swap exercise → approve → book 3 weekly sessions → open workout → log a set → check-in → check in session (credits 12 → 11) → library search → habit toggle → settings/audit → sign out → client sign in → client home, program, workout, habits, progress, desktop layout.

## 4. Not yet verified (needs the live site)

- Real sign-in, email confirmation and password-reset emails against live Supabase
- Invite link round trip on a phone
- Cross-device sync on two real devices
- iPhone Safari / Android Chrome hardware checks
- Print → Save as PDF on iOS

## 5. Known limitations

- Supabase’s built-in email sender only delivers to the project team’s own addresses and is rate-limited (a few per hour). Coach sign-up and password-reset emails work for the owner; for other coaches set up custom SMTP (e.g. Resend, free tier) in Auth settings. Client access uses copy-and-send invite links, so it doesn't depend on email.
- No automatic backups on the free plan; use the JSON backup.
- Invoices, payments, nutrition and AI food photos are Phase 2.

## V0.10 · AI Coach (Dec 11, 2026)
- Coach-only AI assistant (workout adjustments + meal photo/text calorie estimates). Each workspace connects its own Claude, OpenAI or Gemini key.
- Key stored encrypted in Supabase Vault via `cp_set_ai_key` (workspace owner only). Browser roles cannot read `secret_id`, `vault.decrypted_secrets` or call `cp_ai_key_for_service` (service_role only). Verified by SQL impersonation: stranger set DENIED, authenticated key read DENIED, secret_id select DENIED, vault read DENIED, owner set OK.
- Edge function `ai-coach` (verify_jwt): caller must be a member of the client's workspace; context is scoped to that one client; daily request limit per workspace; usage logged in `coachpilot_ai_usage`.
- AI changes are proposals: the coach confirms before a program day is replaced or a meal is saved.
- Not yet tested against a live AI provider (no key connected at release).
