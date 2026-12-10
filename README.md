# CoachPilot AI · V0.8 private beta

Cloud coaching platform for independent fitness coaches. A coach manages clients, programs, sessions, credits and habits; each client signs in to their own dashboard. It's kept separate from CoachCreator AI.

- **Frontend:** static site (`index.html`, `app.js`, `config.js`, self-hosted `vendor/supabase.js`), hosted on GitHub Pages
- **Backend:** Supabase project `coachpilot-ai` (ref `ybxhlhyxcueuzxvvvvil`, Singapore, free plan)
- **Auth:** Supabase email + password, invite links, password recovery
- **Security:** Row Level Security on every table, workspace (tenant) isolation, coach-only notes table, audit log

No client records are stored in this repository. The V0.6 HTML contained 10 real client profiles; it was **not** copied here and must stay private.

## What's in V0.7

| Area | Coach | Client |
|---|---|---|
| Clients | Add/edit, archive, search, next/previous, goal highlight, coach-only health notes | Sees own profile and goal only |
| Access | Create invite link, resend, revoke; manage clients before they activate | Sets password from invite link |
| Programs | Generate block (V0.6 engine: equipment, limitations, level, e1RM, periodization), edit, swap, reorder, add, approve/unpublish, print/PDF | Sees approved blocks only, demo videos, print/PDF |
| Sessions | Book (weekly repeat), check-in, no-show, late-cancel, edit, delete, reminder message | Sees own sessions, confirms attendance |
| Credits | Ledger per service; automatic deduction/restoration by database trigger | Sees balance |
| Workouts | Log kg / reps / RPE / RIR per set, timer, rest timer, PR alerts, readiness check-in, auto progression/deload/return | Same, for own sessions |
| Library | 34 shared exercises with instructions + demo search links; add custom exercises | Browse |
| Habits | Set habits per client, weekly colour grid | Daily “Done” + weekly grid |
| Reports | Strength progression (best kg, e1RM, change), attendance | Same for self |
| Settings | Business details, load step, backup (JSON), audit log, change password | Change password |

### New in V0.8 (Everfit-style tracking)

| Area | Coach | Client |
|---|---|---|
| Past lifts | **Paste notes** (e.g. `Nov 21: squat 30 kg x12; deadlift 25 kg x12`, `May 2025 lb: bench 25x3`) → preview → save; **Quick add** with recent-exercise chips and “Save & next”. lb auto-converted to kg. Programs use past lifts as starting loads and e1RM. | Sees own past lifts in Progress |
| Body metrics | Weight, body fat, waist, hip, chest, arm, thigh, neck, calf with trend charts | Logs own weight/measurements |
| Progress photos | Private storage; only coach and client can view (signed links, 1 hour) | Uploads from phone camera |
| Weekly check-in | Review answers, reply with feedback, “needs review” badge | Weekly form: weight, energy, sleep, stress, hunger, adherence, wins, struggles, questions |
| Chat | Per-client thread with unread badges | Chat with coach |
| Nutrition | Set calories/protein/carbs/fat/water targets | Log meals (estimates), +250/+500 ml water, 7-day table |
| Online workouts | — | **Start workout** from the program without a booked session; **Finish workout** (never uses credits) |
| Today | “Needs attention”: unread messages, check-ins to review, clients with no workout in 7 days | Home shows new messages, check-in reminder, nutrition today |
| Phone | Auto-update to the newest version, Add to Home Screen icon, sets saved offline and uploaded when signal returns | same |

Not built yet: invoices and payments (PayMongo), package catalogue, AI food-photo estimates, multi-coach staff invites, subscription plans.

## Deploy / update

1. Push to `main`. GitHub Pages serves the repo root (`Settings → Pages → Deploy from branch → main / root`).
2. In Supabase → **Authentication → URL Configuration**:
   - Site URL: `https://printcrafthings-hue.github.io/coachpilot-ai/`
   - Redirect URLs: `https://printcrafthings-hue.github.io/coachpilot-ai/**`
3. Database changes go in `supabase/migrations/` (numbered, applied in order). The Edge Function lives in `supabase/functions/invite-client/`.

`config.js` holds the project URL and **publishable** key only. Never add the service-role/secret key, database password or any private key to this repo.

## Administrator guide (coach / owner)

1. Open the site and choose **New coach**. Confirm your email, sign in, and create your workspace (business name).
2. **Clients → Add client.** Fill in goal, level, days per week, equipment. Put limitations and health details in the coach-only section.
3. **Add credits** on the client page (e.g. 12 sessions, reason “Package purchase”).
4. **Programs → Generate block.** Review every exercise, edit loads, then **Approve & publish**. Clients see only approved blocks.
5. **Sessions → Book session** (repeat weekly). After training, tap **Check in · use 1 credit**. Late cancels and no-shows deduct automatically; changing back restores the credit.
6. **Invite the client:** client page → **Create invite link** → **Copy message** → send by Messenger/Viber/SMS. The link works once. Use **Resend access link** if it expires, **Revoke access** to remove access (records stay).
7. **Settings → Download backup** weekly. Keep backups private.

## Client onboarding (send to clients)

1. Open the link from your coach on your phone.
2. Create a password. Then bookmark the page or use **Share → Add to Home Screen**.
3. **Home** shows your goal, next sessions, credits and today’s habits.
4. Before training, open the session and do the **check-in** (sleep, energy, soreness, stress, any pain).
5. Log each set: weight (kg), reps, RPE, then tick **Done**. Your progress updates automatically.
6. Forgot your password? Ask your coach for a new access link.

## Backup and rollback

- **Data backup:** Settings → Download backup (JSON, all workspace tables). The Supabase free plan has no automatic point-in-time recovery; take manual backups weekly.
- **Restore:** in this beta, restore is done by an administrator from the JSON file (insert rows with the Supabase SQL editor). A restore button is planned for Phase 2.
- **Code rollback:** every deploy is a git commit. To roll back: `git revert <commit>` and push, or in GitHub re-deploy an earlier commit.
- **Database rollback:** migrations are additive. To undo one, write a new migration that reverses it. Never drop tables that hold client data without a backup.

See `docs/` for the testing and security reports.
