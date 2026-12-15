# Own your CRM · v1 (MVP)

AI front desk para sa small fitness studios at coaches. Isang Cloudflare Worker + isang D1 database, naka-deploy sa **sariling Cloudflare account ng client**.

What it does:

1. **Messenger AI chatbot** (OpenAI API). Sumasagot gamit ang Studio info/FAQ na nilagay ng coach.
2. **Booking sa chat.** Kinukuha ang pangalan, number at slot, tapos nagbu-book.
3. **Auto reminders**, 24 oras at 2 oras bago ang session (cron, every 15 min).
4. **Handoff sa coach.** Kapag hindi alam ng bot, injury, reschedule o reklamo, titigil ang bot at lalabas sa dashboard na "Kailangan ka".
5. **Dashboard** (`/admin`): leads, chat history, sagot bilang coach, bookings, attendance (sumipot / no-show), open slots, settings.
6. **Web test chat** (`/chat`): parang Messenger, para sa demo kahit wala pang FB Page connection. Puwedeng i-off sa Settings.

**v2 (nasa dashboard din):**

7. **Clients:** automatic mula sa booking, o walk-in. May notes, packages at credits (−1 kada sumipot/no-show, bumabalik kapag in-undo).
8. **Workout program** at **Nutrition/macros:** AI draft kada client, ine-edit, sine-save at pini-print ng coach.
9. **Habits:** 7-day tick grid kada client.
10. **Sales (POS):** record ng benta (Cash, GCash, Maya, Card, Bank transfer) at totals kada araw at buwan. Walang online payment gateway.
11. **Content** (galing sa CoachCreator AI): brand profile, AI 30-day content plan, AI reel script (hook, script, caption, CTA), Approve at Copy.

**v3 (galing sa Toothful CRM, ginawang pang-fitness):**

12. **Today tab:** sessions ngayon at to-do (kailangan ka, draft ng bot, bagong leads, check-in due, paubos o mag-e-expire na stock).
13. **Lead pipeline:** New, Contacted, Booked, Sumipot, Lost. Automatic: booking = Booked, sumipot = Sumipot, sagot ng coach = Contacted. Puwedeng mag-add ng walk-in/referral na lead.
14. **Client profile at health screening:** birthday, sex, emergency contact, source, Active/Inactive, privacy consent, injuries, conditions, gamot, red alert.
15. **Progress check-ins:** timbang, body fat %, waist, notes at next check-in date.
16. **Bot mode** sa Settings: Auto, Draft (ikaw ang magse-send) o Off. Kapag sumagot ang coach, tahimik ang bot nang 24 oras.
17. **Inventory:** stock, alert level at expiry.
18. **CSV import** ng clients (name, phone, email, notes).
19. **Install sa phone:** buksan ang /admin sa phone, tapos Add to Home Screen.

**v4:**

20. **English** ang buong dashboard, test chat, website at bot replies.
21. **Left sidebar** para sa tabs (sa phone, nasa taas at puwedeng i-scroll).
22. **Business name** sa Settings, lalabas sa sidebar, browser tab, test chat, website at install name.
23. **Website funnel** (`/site`): headline, subheadline, offer, button text at thank-you message, ine-edit sa **Website** tab. Ang form (name, mobile, email, goal) ay pumapasok sa Leads bilang New, channel `website`.


## Files

| File | Para saan |
|---|---|
| `src/index.js` | Bot, booking, reminders, webhook, admin API |
| `src/pages.js` | Dashboard at test chat (HTML) |
| `src/schema.sql` | Database tables (auto-created sa unang request) |
| `wrangler.toml` | Cloudflare config |

## Deploy sa client (mga 30 min)

Kailangan: Cloudflare account ng client, OpenAI API key ng client, FB Page kung saan admin ang client.

```bash
cd own-your-crm
npx wrangler login                       # account ng client
npx wrangler d1 create own-your-crm      # kopyahin ang database_id sa wrangler.toml
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put OPENAI_API_KEY
npx wrangler deploy
```

Buksan ang `https://own-your-crm.<subdomain>.workers.dev/admin`, ilagay ang studio info at open slots, at i-test sa `/chat`.

### Messenger connection

1. Sa [Meta for Developers](https://developers.facebook.com/), gumawa ng app (Business type), idagdag ang **Messenger** product.
2. I-generate ang **Page access token** ng Page ng client, tapos `npx wrangler secret put FB_PAGE_TOKEN`.
3. Pumili ng kahit anong text bilang verify token: `npx wrangler secret put FB_VERIFY_TOKEN`.
4. Optional pero mas safe: `npx wrangler secret put FB_APP_SECRET` (App secret, para sigurado na galing sa Meta ang webhooks).
5. Webhook: Callback URL = `https://.../webhook`, Verify token = yung nasa step 3. I-subscribe ang Page sa `messages`.
6. Habang nasa Development mode ang Meta app, admins/testers lang ng app ang masasagot ng bot. Para sa publiko, kailangan ng App Review (`pages_messaging`).

### Mga dapat malaman

- **Reminders sa Messenger:** pinapayagan ng Meta ang normal na message sa loob ng 24 oras mula sa huling message ng tao. Kapag lampas na, puwedeng ma-reject ang reminder. Lalabas iyon sa Bookings bilang "hindi naipadala, i-text mo". May `MESSENGER_TAG` variable kung may approved tag/template na ang client. SMS/email reminders ay v1.1.
- **OpenAI model** ay nasa Settings (default `gpt-5.4-mini`). Palitan kung may mas mura o mas bagong model.
- Huwag i-commit ang secrets. Local testing: ilagay sa `.dev.vars` (naka-gitignore).

## Local test

```bash
npx wrangler dev --local --test-scheduled
# reminders: curl "http://localhost:8787/__scheduled?cron=*/15+*+*+*+*"
```
