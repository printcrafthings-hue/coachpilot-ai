// Own your CRM v1: Messenger AI front desk + booking + reminders + simple dashboard.
// One Cloudflare Worker + one D1 database, deployed to each client's own Cloudflare account.
import SCHEMA from "./schema.sql";
import { ADMIN_HTML, CHAT_HTML, ICON_SVG, SITE_HTML } from "./pages.js";

const TZ = "Asia/Manila";
const TZ_OFFSET_MS = 8 * 3600 * 1000; // Manila has no daylight saving
const HOUR = 3600 * 1000;
const METHODS = ["Cash", "GCash", "Maya", "Card", "Bank transfer"];

const DEFAULT_SETTINGS = {
  studio_name: "Demo Fitness Studio",
  studio_info:
    "Location: (add your address)\n" +
    "Services: 1-on-1 personal training, small group classes\n" +
    "Prices: Trial session ₱500. 10-session package ₱8,000.\n" +
    "Hours: Mon-Sat 6AM-9PM\n" +
    "FAQ: No membership fee. Bring water and a towel.",
  openai_model: "gpt-5.4-mini",
  web_chat_enabled: "1",
  reminder_24h: "Hi {name}! Quick reminder: you have a session on {time} at {studio}. See you! Reply here if you need to reschedule.",
  reminder_2h: "Hi {name}! See you in 2 hours ({time}) at {studio}. 💪",
  brand_niche: "",
  brand_audience: "",
  brand_voice: "",
  brand_offer: "",
  bot_mode: "auto", // auto = bot replies, draft = coach approves each reply, off = coach replies
  // Website funnel page (/site)
  site_enabled: "1",
  site_headline: "Get fit with a coach who knows your goals",
  site_subheadline: "1-on-1 and small group training. Book your first session today.",
  site_offer: "Free fitness assessment\nA plan made for your goal\nFriendly coaches, no judgment",
  site_cta: "Claim my free trial",
  site_thanks: "Thanks! We got your details. Our coach will message you soon.",
};
const escHtml = (v) => String(v ?? "").replace(/[&<>"'\\`$]/g, (c) => "&#" + c.charCodeAt(0) + ";");
const STAGES = ["new", "contacted", "booked", "showed", "lost"];
const manilaDay = (ms = Date.now()) => new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
const num = (v) => (v === "" || v == null || isNaN(parseFloat(v)) ? null : parseFloat(v));

// ---------- helpers ----------
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const html = (body) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });

function fmtTime(ms) {
  return new Date(ms).toLocaleString("en-PH", {
    timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}
// "2026-12-20T07:00" typed in Manila time -> epoch ms
function manilaLocalToMs(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s || "");
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - TZ_OFFSET_MS;
}

let schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  const stmts = SCHEMA.replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean);
  const create = stmts.filter((s) => !/^ALTER/i.test(s));
  await env.DB.batch(create.map((s) => env.DB.prepare(s)));
  for (const s of stmts.filter((s) => /^ALTER/i.test(s))) {
    try { await env.DB.prepare(s).run(); } catch (e) { if (!/duplicate column/i.test(String(e))) throw e; }
  }
  schemaReady = true;
}

async function getSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings").all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of results) s[r.key] = r.value;
  return s;
}

async function getOrCreateLead(env, channel, externalId) {
  const now = Date.now();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO leads (channel, external_id, created_at, last_msg_at) VALUES (?, ?, ?, ?)"
  ).bind(channel, externalId, now, now).run();
  return env.DB.prepare("SELECT * FROM leads WHERE channel = ? AND external_id = ?").bind(channel, externalId).first();
}

async function addMessage(env, leadId, role, content) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO messages (lead_id, role, content, created_at) VALUES (?, ?, ?, ?)").bind(leadId, role, content, now),
    env.DB.prepare("UPDATE leads SET last_msg_at = ? WHERE id = ?").bind(now, leadId),
  ]);
}

// ---------- Messenger ----------
async function sendMessenger(env, psid, text, isReminder = false) {
  if (!env.FB_PAGE_TOKEN) return { ok: false, error: "FB_PAGE_TOKEN not set" };
  const base = env.GRAPH_BASE_URL || "https://graph.facebook.com";
  const version = env.GRAPH_VERSION || "v23.0";
  const body = { recipient: { id: psid }, message: { text } };
  if (isReminder && env.MESSENGER_TAG) {
    body.messaging_type = "MESSAGE_TAG";
    body.tag = env.MESSENGER_TAG;
  } else {
    body.messaging_type = isReminder ? "UPDATE" : "RESPONSE";
  }
  const res = await fetch(`${base}/${version}/me/messages?access_token=${encodeURIComponent(env.FB_PAGE_TOKEN)}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return res.ok ? { ok: true } : { ok: false, error: await res.text() };
}

async function verifyMetaSignature(env, request, raw) {
  if (!env.FB_APP_SECRET) return true;
  const sig = request.headers.get("x-hub-signature-256") || "";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.FB_APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return sig === "sha256=" + hex;
}

async function handleWebhookEvent(env, body) {
  for (const entry of body.entry || []) {
    for (const ev of entry.messaging || []) {
      const text = ev.message && !ev.message.is_echo && ev.message.text;
      if (!text) continue;
      const lead = await getOrCreateLead(env, "messenger", ev.sender.id);
      const reply = await botReply(env, lead, text);
      if (reply) {
        const r = await sendMessenger(env, ev.sender.id, reply);
        if (!r.ok) console.log("messenger send failed", r.error);
      }
    }
  }
}

// ---------- AI front desk ----------
const TOOLS = [
  {
    type: "function",
    function: {
      name: "book_slot",
      description: "Book an open slot for this person. Only call after you have their name, mobile number and they picked a slot.",
      parameters: {
        type: "object",
        properties: {
          slot_id: { type: "integer" },
          name: { type: "string" },
          phone: { type: "string" },
        },
        required: ["slot_id", "name", "phone"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "handoff_to_coach",
      description: "Pass the chat to the human coach: question not answered by the studio info, complaint, injury/medical question, reschedule or cancel, or the person asks for a human.",
      parameters: { type: "object", properties: { reason: { type: "string" } }, required: ["reason"] },
    },
  },
];

async function runTool(env, lead, name, args) {
  if (name === "book_slot") {
    const now = Date.now();
    const r = await env.DB.prepare("UPDATE slots SET lead_id = ? WHERE id = ? AND lead_id IS NULL AND client_id IS NULL AND starts_at > ?")
      .bind(lead.id, args.slot_id, now).run();
    if (!r.meta.changes) return { ok: false, error: "Slot is no longer available." };
    await env.DB.prepare("UPDATE leads SET name = ?, phone = ?, stage = 'booked' WHERE id = ?").bind(args.name, args.phone, lead.id).run();
    await env.DB.prepare("INSERT INTO clients (lead_id, name, phone, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(lead_id) DO UPDATE SET phone = COALESCE(clients.phone, excluded.phone)")
      .bind(lead.id, args.name, args.phone, now).run();
    await env.DB.prepare("UPDATE slots SET client_id = (SELECT id FROM clients WHERE lead_id = ?) WHERE id = ?").bind(lead.id, args.slot_id).run();
    const slot = await env.DB.prepare("SELECT starts_at FROM slots WHERE id = ?").bind(args.slot_id).first();
    return { ok: true, booked_time: fmtTime(slot.starts_at) };
  }
  if (name === "handoff_to_coach") {
    await env.DB.prepare("UPDATE leads SET needs_human = 1, handoff_reason = ? WHERE id = ?").bind(args.reason || "", lead.id).run();
    return { ok: true };
  }
  return { ok: false, error: "unknown tool" };
}

async function botReply(env, lead, text) {
  text = String(text).slice(0, 1000);
  await addMessage(env, lead.id, "user", text);
  lead = await env.DB.prepare("SELECT * FROM leads WHERE id = ?").bind(lead.id).first();
  if (lead.needs_human) return null; // coach is handling this chat
  if (lead.paused_until && lead.paused_until > Date.now()) return null; // coach replied in the last 24h

  const s = await getSettings(env);
  if (s.bot_mode === "off") {
    await env.DB.prepare("UPDATE leads SET needs_human = 1, handoff_reason = ? WHERE id = ?").bind("Bot is Off", lead.id).run();
    return null;
  }
  const draft = s.bot_mode === "draft";
  const now = Date.now();
  const { results: open } = await env.DB.prepare(
    "SELECT id, starts_at FROM slots WHERE lead_id IS NULL AND client_id IS NULL AND starts_at > ? AND starts_at < ? ORDER BY starts_at LIMIT 30"
  ).bind(now + HOUR, now + 14 * 24 * HOUR).all();
  const { results: mine } = await env.DB.prepare(
    "SELECT starts_at FROM slots WHERE lead_id = ? AND starts_at > ? ORDER BY starts_at"
  ).bind(lead.id, now).all();
  const { results: history } = await env.DB.prepare(
    "SELECT role, content FROM messages WHERE lead_id = ? ORDER BY id DESC LIMIT 20"
  ).bind(lead.id).all();

  const system = [
    `You are the friendly front desk of ${s.studio_name}, a fitness studio in the Philippines.`,
    "Reply in English. Keep replies short (1-3 sentences), warm, no markdown.",
    "Only use facts from STUDIO INFO. Never invent prices, schedules or promos. If you don't know, call handoff_to_coach and tell them the coach will reply soon.",
    draft
      ? "Goal: help them pick a slot from OPEN SLOTS and get their name and mobile number. You cannot book: say the coach will confirm the booking."
      : "Goal: book a trial/session. To book you need: their name, mobile number, and one slot from OPEN SLOTS. Then call book_slot and confirm the day and time.",
    "For injuries or medical questions, reschedule/cancel requests, complaints, or if they ask for a person: call handoff_to_coach.",
    `Current time: ${fmtTime(now)} (Manila).`,
    `STUDIO INFO:\n${s.studio_info}`,
    "OPEN SLOTS (id: time):\n" + (open.length ? open.map((o) => `${o.id}: ${fmtTime(o.starts_at)}`).join("\n") : "none right now, offer to have the coach message them"),
    mine.length ? "THIS PERSON ALREADY BOOKED: " + mine.map((m) => fmtTime(m.starts_at)).join(", ") : "",
    lead.name ? `Known name: ${lead.name}` : "",
  ].filter(Boolean).join("\n\n");

  const messages = [{ role: "system", content: system }, ...history.reverse().map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.content }))];

  let reply;
  try {
    reply = await callOpenAI(env, s, lead, messages, draft ? TOOLS.filter((t) => t.function.name !== "book_slot") : TOOLS);
  } catch (e) {
    console.log("openai error", String(e));
    reply = "Thanks for your message! Our coach will get back to you as soon as possible. 🙏";
    await env.DB.prepare("UPDATE leads SET needs_human = 1, handoff_reason = ? WHERE id = ?").bind("Bot error: " + String(e).slice(0, 200), lead.id).run();
  }
  if (draft) {
    // Draft mode: nothing goes out until the coach presses "Send draft"
    await env.DB.prepare("UPDATE leads SET draft_text = ? WHERE id = ?").bind(reply, lead.id).run();
    return null;
  }
  await addMessage(env, lead.id, "assistant", reply);
  return reply;
}

async function callOpenAI(env, s, lead, messages, tools = TOOLS) {
  if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY not set");
  const base = env.OPENAI_BASE_URL || "https://api.openai.com/v1";
  for (let i = 0; i < 4; i++) {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model: s.openai_model, messages, tools }),
    });
    if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const msg = (await res.json()).choices[0].message;
    if (!msg.tool_calls || !msg.tool_calls.length) return (msg.content || "").trim() || "👍";
    messages.push(msg);
    for (const tc of msg.tool_calls) {
      let args = {};
      try { args = JSON.parse(tc.function.arguments || "{}"); } catch {}
      const result = await runTool(env, lead, tc.function.name, args);
      messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result) });
    }
  }
  throw new Error("Too many tool rounds");
}

// ---------- AI plans ----------
async function askOpenAI(env, model, prompt, system = PLAN_RULES) {
  if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY not set");
  const base = env.OPENAI_BASE_URL || "https://api.openai.com/v1";
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return ((await res.json()).choices[0].message.content || "").trim();
}
const PLAN_RULES =
  "You are an experienced, certified strength coach and sports nutritionist writing a DRAFT for a coach to review. " +
  "Write in simple English a Filipino client understands. Plain text only: no markdown symbols (#, *, |), use short lines and dashes. " +
  "Be safe and conservative; respect every injury or limitation listed. Never give medical advice; say 'check with your doctor' when relevant.";
const field = (label, v) => (v ? `${label}: ${v}\n` : "");
function workoutPrompt(c, b) {
  return "Make a workout program.\n" + field("Client", c.name) + field("Coach notes", c.notes) +
    field("Goal", b.goal) + field("Level", b.level) + field("Days per week", b.days) + field("Weeks", b.weeks) +
    field("Equipment", b.equipment) + field("Injuries/limitations", b.limitations) +
    "Format: for each week and day, list warm-up, then exercises as 'Exercise - sets x reps - rest - RPE', then cool-down. " +
    "Add a short progression rule per week and a deload note if more than 4 weeks.";
}
function nutritionPrompt(c, b) {
  return "Make a nutrition plan.\n" + field("Client", c.name) + field("Coach notes", c.notes) +
    field("Goal", b.goal) + field("Sex", b.sex) + field("Age", b.age) + field("Weight (kg)", b.weight) + field("Height (cm)", b.height) +
    field("Activity", b.activity) + field("Food preferences/allergies", b.prefs) +
    "Include: daily calories and macros (protein/carbs/fat in grams) with one line on how you computed them, " +
    "water target, then a sample 1-day Filipino meal plan (budget-friendly, common foods like rice, eggs, chicken, fish, vegetables) with grams per meal, and 5 simple habits.";
}

// ---------- Content (from CoachCreator AI) ----------
const CONTENT_RULES =
  "You are a social media content strategist for Filipino fitness coaches and studios, writing a DRAFT the coach will review. " +
  "Write in clear, natural English unless the brand voice says otherwise. Plain text only: no markdown symbols (#, *, |), use short lines and dashes. " +
  "Be practical for one coach filming on a phone. No fake claims, no guaranteed results, no medical advice.";
const brandText = (s) =>
  field("Business", s.studio_name) + field("Niche", s.brand_niche) + field("Target audience", s.brand_audience) +
  field("Brand voice", s.brand_voice) + field("Main offer", s.brand_offer) + field("Studio info", s.studio_info);
function contentPlanPrompt(s) {
  return "Make a 30-day content plan.\n" + brandText(s) +
    "Include: 3-4 content pillars, how many posts per week and which days, a simple weekly filming workflow, " +
    "one KPI to track, then a day-by-day list for 30 days (Day 1 to Day 30: pillar - topic - hook).";
}
function scriptPrompt(s, b, plan) {
  return "Write ONE short-form video script.\n" + brandText(s) + field("Platform", b.platform) + field("Post date", b.date) +
    field("Topic (from coach)", b.topic) + (plan ? "Approved 30-day plan (pick a fitting topic from it if no topic given):\n" + plan.slice(0, 4000) + "\n" : "") +
    "Return these parts: TOPIC, HOOK (first 3 seconds), SCRIPT (30-45 seconds, with what to show on screen), CAPTION, HASHTAGS (5), CTA.";
}

// ---------- reminders (cron) ----------
async function sendReminders(env) {
  const s = await getSettings(env);
  const now = Date.now();
  const { results } = await env.DB.prepare(
    `SELECT slots.*, leads.channel, leads.external_id, leads.name FROM slots JOIN leads ON leads.id = slots.lead_id
     WHERE slots.attendance IS NULL AND slots.starts_at > ? AND slots.starts_at <= ?
       AND (slots.reminded_24 = 0 OR slots.reminded_2 = 0)`
  ).bind(now, now + 24 * HOUR).all();
  let sent = 0;
  for (const r of results) {
    const left = r.starts_at - now;
    let kind = null;
    if (left <= 2 * HOUR && !r.reminded_2) kind = "2h";
    else if (left > 2 * HOUR && !r.reminded_24) kind = "24h";
    if (!kind) continue;
    if (kind === "24h" && left < 12 * HOUR) {
      // booked less than 12h before the session: skip the 24h reminder, the 2h one still goes out
      await env.DB.prepare("UPDATE slots SET reminded_24 = 1 WHERE id = ?").bind(r.id).run();
      continue;
    }
    const tpl = kind === "2h" ? s.reminder_2h : s.reminder_24h;
    const text = tpl.replaceAll("{name}", r.name || "").replaceAll("{time}", fmtTime(r.starts_at)).replaceAll("{studio}", s.studio_name);
    let ok = true;
    if (r.channel === "messenger") {
      const res = await sendMessenger(env, r.external_id, text, true);
      ok = res.ok;
      if (!ok) console.log("reminder failed", r.id, res.error);
    }
    if (ok) await addMessage(env, r.lead_id, "assistant", text); // web chat sees it in its thread
    const cols = kind === "2h" ? "reminded_2 = 1, reminded_24 = 1" : "reminded_24 = 1";
    await env.DB.prepare(`UPDATE slots SET ${cols}, remind_failed = ? WHERE id = ?`).bind(ok ? 0 : 1, r.id).run();
    if (ok) sent++;
  }
  return sent;
}

// One credit is used when a booked session is marked "showed" or "no_show"; it comes back if that is undone.
async function chargeSlot(env, slotId) {
  const slot = await env.DB.prepare("SELECT * FROM slots WHERE id = ?").bind(slotId).first();
  await env.DB.prepare("DELETE FROM credit_ledger WHERE slot_id = ?").bind(slotId).run();
  if (slot && slot.client_id && (slot.attendance === "showed" || slot.attendance === "no_show")) {
    await env.DB.prepare("INSERT INTO credit_ledger (client_id, change, reason, slot_id, created_at) VALUES (?, -1, ?, ?, ?)")
      .bind(slot.client_id, slot.attendance === "showed" ? "Session: " + fmtTime(slot.starts_at) : "No-show: " + fmtTime(slot.starts_at), slotId, Date.now()).run();
  }
}

// ---------- admin API ----------
function isAdmin(request, env) {
  const auth = request.headers.get("authorization") || "";
  return !!env.ADMIN_PASSWORD && auth === `Bearer ${env.ADMIN_PASSWORD}`;
}

async function adminApi(request, env, path) {
  if (!isAdmin(request, env)) return json({ error: "unauthorized" }, 401);
  const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
  const now = Date.now();

  if (path === "/api/admin/state") {
    const settings = await getSettings(env);
    const leads = (await env.DB.prepare("SELECT * FROM leads ORDER BY needs_human DESC, (draft_text IS NOT NULL) DESC, last_msg_at DESC LIMIT 200").all()).results;
    const slots = (await env.DB.prepare(
      `SELECT slots.*, COALESCE(clients.name, leads.name) AS name, COALESCE(clients.phone, leads.phone) AS phone,
              COALESCE(leads.channel, 'walk-in') AS channel
       FROM slots LEFT JOIN leads ON leads.id = slots.lead_id LEFT JOIN clients ON clients.id = slots.client_id
       WHERE slots.starts_at > ? ORDER BY slots.starts_at LIMIT 300`
    ).bind(now - 14 * 24 * HOUR).all()).results.map((x) => ({ ...x, time: fmtTime(x.starts_at) }));
    const checks = {
      openai_key: !!env.OPENAI_API_KEY, fb_page_token: !!env.FB_PAGE_TOKEN,
      fb_verify_token: !!env.FB_VERIFY_TOKEN, fb_app_secret: !!env.FB_APP_SECRET,
    };
    const clients = (await env.DB.prepare(
      `SELECT clients.*, COALESCE((SELECT SUM(change) FROM credit_ledger WHERE client_id = clients.id), 0) AS credits
       FROM clients ORDER BY name LIMIT 500`).all()).results;
    const packages = (await env.DB.prepare("SELECT * FROM packages WHERE active = 1 ORDER BY sessions").all()).results;
    const inventory = (await env.DB.prepare("SELECT * FROM inventory WHERE archived = 0 ORDER BY name").all()).results;
    return json({ settings, leads, slots, clients, packages, inventory, checks, now, today: manilaDay(now), soon: manilaDay(now + 30 * 24 * HOUR) });
  }
  if (path === "/api/admin/settings") {
    const stmts = Object.keys(DEFAULT_SETTINGS).filter((k) => k in body).map((k) =>
      env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, String(body[k])));
    if (stmts.length) await env.DB.batch(stmts);
    return json({ ok: true });
  }
  if (path === "/api/admin/slots/add") {
    const start = manilaLocalToMs(body.start);
    if (!start) return json({ error: "bad date" }, 400);
    const weeks = Math.min(Math.max(parseInt(body.weeks || 1, 10), 1), 12);
    const stmts = [];
    for (let w = 0; w < weeks; w++) stmts.push(env.DB.prepare("INSERT INTO slots (starts_at) VALUES (?)").bind(start + w * 7 * 24 * HOUR));
    await env.DB.batch(stmts);
    return json({ ok: true, added: weeks });
  }
  if (path === "/api/admin/slots/delete") {
    await env.DB.prepare("DELETE FROM slots WHERE id = ? AND lead_id IS NULL AND client_id IS NULL").bind(body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/slots/attendance") {
    const v = ["showed", "no_show"].includes(body.attendance) ? body.attendance : null;
    await env.DB.prepare("UPDATE slots SET attendance = ? WHERE id = ?").bind(v, body.id).run();
    await chargeSlot(env, body.id);
    if (v === "showed") await env.DB.prepare("UPDATE leads SET stage = 'showed' WHERE id = (SELECT lead_id FROM slots WHERE id = ?) AND stage <> 'lost'").bind(body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/slots/cancel") {
    await env.DB.prepare("UPDATE slots SET lead_id = NULL, client_id = NULL, attendance = NULL, reminded_24 = 0, reminded_2 = 0, remind_failed = 0 WHERE id = ?").bind(body.id).run();
    await env.DB.prepare("DELETE FROM credit_ledger WHERE slot_id = ?").bind(body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/lead") {
    const lead = await env.DB.prepare("SELECT * FROM leads WHERE id = ?").bind(body.id).first();
    const msgs = (await env.DB.prepare("SELECT role, content, created_at FROM messages WHERE lead_id = ? ORDER BY id").bind(body.id).all()).results;
    return json({ lead, messages: msgs });
  }
  if (path === "/api/admin/lead/reply") {
    const lead = await env.DB.prepare("SELECT * FROM leads WHERE id = ?").bind(body.id).first();
    if (!lead || !body.text) return json({ error: "missing" }, 400);
    if (lead.channel === "messenger") {
      const r = await sendMessenger(env, lead.external_id, body.text);
      if (!r.ok) return json({ error: r.error }, 502);
    }
    await addMessage(env, lead.id, "coach", body.text);
    await env.DB.prepare("UPDATE leads SET paused_until = ?, draft_text = NULL, stage = CASE WHEN stage = 'new' THEN 'contacted' ELSE stage END WHERE id = ?")
      .bind(now + 24 * HOUR, lead.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/lead/bot") {
    // bot_on = true: hand the chat back to the bot
    await env.DB.prepare("UPDATE leads SET needs_human = ?, handoff_reason = CASE WHEN ? = 0 THEN NULL ELSE handoff_reason END, paused_until = CASE WHEN ? = 0 THEN NULL ELSE paused_until END WHERE id = ?")
      .bind(body.bot_on ? 0 : 1, body.bot_on ? 0 : 1, body.bot_on ? 0 : 1, body.id).run();
    return json({ ok: true });
  }
  // ----- v2: clients, packages, credits -----
  if (path === "/api/admin/clients/save") {
    const name = String(body.name || "").trim();
    if (!name) return json({ error: "Name is required" }, 400);
    if (body.id) {
      await env.DB.prepare("UPDATE clients SET name = ?, phone = ?, email = ?, notes = ? WHERE id = ?")
        .bind(name, body.phone || null, body.email || null, body.notes || null, body.id).run();
      if ("status" in body) {
        const t = (k) => (body[k] ? String(body[k]).slice(0, 2000) : null);
        await env.DB.prepare(
          `UPDATE clients SET birthday = ?, sex = ?, emergency_contact = ?, source = ?, status = ?, consent = ?,
             injuries = ?, conditions = ?, medications = ?, alert = ?, next_checkin = ? WHERE id = ?`
        ).bind(isDay(body.birthday) ? body.birthday : null, t("sex"), t("emergency_contact"), t("source"),
          body.status === "inactive" ? "inactive" : "active", body.consent ? 1 : 0,
          t("injuries"), t("conditions"), t("medications"), t("alert"), isDay(body.next_checkin) ? body.next_checkin : null, body.id).run();
      }
      return json({ ok: true, id: body.id });
    }
    const r = await env.DB.prepare("INSERT INTO clients (name, phone, email, notes, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(name, body.phone || null, body.email || null, body.notes || null, now).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }
  if (path === "/api/admin/clients/get") {
    const client = await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(body.id).first();
    if (!client) return json({ error: "not found" }, 404);
    const ledger = (await env.DB.prepare(
      "SELECT credit_ledger.*, packages.name AS package_name, packages.valid_days FROM credit_ledger LEFT JOIN packages ON packages.id = credit_ledger.package_id WHERE client_id = ? ORDER BY credit_ledger.id DESC"
    ).bind(body.id).all()).results;
    const bookings = (await env.DB.prepare("SELECT id, starts_at, attendance FROM slots WHERE client_id = ? ORDER BY starts_at DESC LIMIT 100")
      .bind(body.id).all()).results.map((x) => ({ ...x, time: fmtTime(x.starts_at) }));
    const credits = ledger.reduce((a, l) => a + l.change, 0);
    const plans = (await env.DB.prepare("SELECT * FROM plans WHERE client_id = ? ORDER BY id DESC").bind(body.id).all()).results;
    const habits = (await env.DB.prepare("SELECT * FROM habits WHERE client_id = ? AND active = 1 ORDER BY id").bind(body.id).all()).results;
    const habitLogs = (await env.DB.prepare(
      "SELECT habit_logs.* FROM habit_logs JOIN habits ON habits.id = habit_logs.habit_id WHERE habits.client_id = ? AND habit_logs.day >= ?"
    ).bind(body.id, new Date(now - 35 * 24 * HOUR).toISOString().slice(0, 10)).all()).results;
    const checkins = (await env.DB.prepare("SELECT * FROM checkins WHERE client_id = ? ORDER BY day DESC, id DESC LIMIT 100").bind(body.id).all()).results;
    return json({ client, ledger, bookings, credits, plans, habits, habitLogs, checkins });
  }
  if (path === "/api/admin/clients/buy") {
    const pkg = await env.DB.prepare("SELECT * FROM packages WHERE id = ?").bind(body.package_id).first();
    if (!pkg) return json({ error: "Package not found" }, 400);
    const paid = body.amount_paid === "" || body.amount_paid == null ? pkg.price : parseInt(body.amount_paid, 10) || 0;
    const method = METHODS.includes(body.method) ? body.method : "Cash";
    const lr = await env.DB.prepare("INSERT INTO credit_ledger (client_id, change, reason, package_id, amount_paid, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(body.client_id, pkg.sessions, "Bought: " + pkg.name + " (" + method + ")", pkg.id, paid, now).run();
    await env.DB.prepare("INSERT INTO sales (client_id, item, amount, method, ledger_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(body.client_id, pkg.name, paid, method, lr.meta.last_row_id, now).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/clients/adjust") {
    const change = parseInt(body.change, 10);
    if (!change) return json({ error: "Enter a number (e.g. 1 or -1)" }, 400);
    await env.DB.prepare("INSERT INTO credit_ledger (client_id, change, reason, created_at) VALUES (?, ?, ?, ?)")
      .bind(body.client_id, change, body.reason || "Manual adjustment", now).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/packages/save") {
    const sessions = parseInt(body.sessions, 10), price = parseInt(body.price, 10);
    if (!body.name || !(sessions > 0) || !(price >= 0)) return json({ error: "Some details are missing" }, 400);
    await env.DB.prepare("INSERT INTO packages (name, sessions, price, valid_days) VALUES (?, ?, ?, ?)")
      .bind(String(body.name), sessions, price, parseInt(body.valid_days, 10) || null).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/packages/delete") {
    await env.DB.prepare("UPDATE packages SET active = 0 WHERE id = ?").bind(body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/slots/book") {
    const r = await env.DB.prepare("UPDATE slots SET client_id = ? WHERE id = ? AND lead_id IS NULL AND client_id IS NULL")
      .bind(body.client_id, body.slot_id).run();
    return r.meta.changes ? json({ ok: true }) : json({ error: "This slot is already booked" }, 409);
  }
  // ----- v2: AI plans (workout program, nutrition) -----
  if (path === "/api/admin/plans/generate") {
    const client = await env.DB.prepare("SELECT * FROM clients WHERE id = ?").bind(body.client_id).first();
    if (!client) return json({ error: "Client not found" }, 404);
    const kind = body.kind === "nutrition" ? "nutrition" : "workout";
    const prompt = kind === "workout" ? workoutPrompt(client, body) : nutritionPrompt(client, body);
    let content;
    try {
      content = await askOpenAI(env, (await getSettings(env)).openai_model, prompt);
    } catch (e) {
      return json({ error: "Could not create the plan: " + String(e).slice(0, 200) }, 502);
    }
    const title = kind === "workout" ? `${body.goal || "Program"} · ${body.days || 3}x/week · ${body.weeks || 4} weeks` : `Nutrition · ${body.goal || ""}`;
    const r = await env.DB.prepare("INSERT INTO plans (client_id, kind, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(client.id, kind, title, content, now, now).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }
  if (path === "/api/admin/plans/save") {
    await env.DB.prepare("UPDATE plans SET content = ?, updated_at = ? WHERE id = ?").bind(String(body.content || ""), now, body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/plans/delete") {
    await env.DB.prepare("DELETE FROM plans WHERE id = ?").bind(body.id).run();
    return json({ ok: true });
  }
  // ----- v2: habits -----
  if (path === "/api/admin/habits/add") {
    const name = String(body.name || "").trim();
    if (!name) return json({ error: "Enter a habit" }, 400);
    await env.DB.prepare("INSERT INTO habits (client_id, name, created_at) VALUES (?, ?, ?)").bind(body.client_id, name, now).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/habits/delete") {
    await env.DB.prepare("UPDATE habits SET active = 0 WHERE id = ?").bind(body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/habits/toggle") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.day || "")) return json({ error: "bad day" }, 400);
    const r = await env.DB.prepare("DELETE FROM habit_logs WHERE habit_id = ? AND day = ?").bind(body.habit_id, body.day).run();
    if (!r.meta.changes) await env.DB.prepare("INSERT INTO habit_logs (habit_id, day) VALUES (?, ?)").bind(body.habit_id, body.day).run();
    return json({ ok: true, done: !r.meta.changes });
  }
  // ----- v2: POS -----
  if (path === "/api/admin/sales/add") {
    const amount = parseInt(body.amount, 10);
    if (!body.item || !(amount >= 0)) return json({ error: "Enter an item and amount" }, 400);
    const method = METHODS.includes(body.method) ? body.method : "Cash";
    await env.DB.prepare("INSERT INTO sales (client_id, item, amount, method, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(body.client_id || null, String(body.item), amount, method, now).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/sales/delete") {
    const sale = await env.DB.prepare("SELECT * FROM sales WHERE id = ?").bind(body.id).first();
    if (sale && sale.ledger_id) await env.DB.prepare("DELETE FROM credit_ledger WHERE id = ?").bind(sale.ledger_id).run();
    await env.DB.prepare("DELETE FROM sales WHERE id = ?").bind(body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/sales") {
    // Manila day and month boundaries
    const m = new Date(now + TZ_OFFSET_MS);
    const dayStart = Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), m.getUTCDate()) - TZ_OFFSET_MS;
    const monthStart = Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), 1) - TZ_OFFSET_MS;
    const list = (await env.DB.prepare(
      "SELECT sales.*, clients.name AS client_name FROM sales LEFT JOIN clients ON clients.id = sales.client_id ORDER BY sales.id DESC LIMIT 200"
    ).all()).results.map((x) => ({ ...x, time: fmtTime(x.created_at) }));
    const byMethod = (await env.DB.prepare("SELECT method, SUM(amount) AS total, COUNT(*) AS n FROM sales WHERE created_at >= ? GROUP BY method")
      .bind(monthStart).all()).results;
    const today = (await env.DB.prepare("SELECT COALESCE(SUM(amount),0) AS t FROM sales WHERE created_at >= ?").bind(dayStart).first()).t;
    const month = byMethod.reduce((a, r) => a + r.total, 0);
    return json({ list, byMethod, today, month, methods: METHODS });
  }
  // ----- Content (from CoachCreator AI) -----
  if (path === "/api/admin/content") {
    const list = (await env.DB.prepare("SELECT * FROM content_items ORDER BY id DESC LIMIT 100").all()).results;
    return json({ list });
  }
  if (path === "/api/admin/content/generate") {
    const s = await getSettings(env);
    const kind = body.kind === "plan" ? "plan" : "script";
    let prompt;
    if (kind === "plan") prompt = contentPlanPrompt(s);
    else {
      const plan = await env.DB.prepare("SELECT content FROM content_items WHERE kind = 'plan' ORDER BY (status = 'approved') DESC, id DESC LIMIT 1").first();
      prompt = scriptPrompt(s, body, plan && plan.content);
    }
    let content;
    try {
      content = await askOpenAI(env, s.openai_model, prompt, CONTENT_RULES);
    } catch (e) {
      return json({ error: "Could not create it: " + String(e).slice(0, 200) }, 502);
    }
    const title = kind === "plan" ? "30-day content plan" : (body.topic || "Reel script");
    const r = await env.DB.prepare(
      "INSERT INTO content_items (kind, title, platform, post_date, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(kind, String(title).slice(0, 120), kind === "plan" ? null : String(body.platform || ""), kind === "plan" ? null : String(body.date || ""), content, now, now).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }
  if (path === "/api/admin/content/save") {
    await env.DB.prepare("UPDATE content_items SET content = ?, updated_at = ? WHERE id = ?").bind(String(body.content || ""), now, body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/content/status") {
    const status = body.status === "approved" ? "approved" : "draft";
    await env.DB.prepare("UPDATE content_items SET status = ?, updated_at = ? WHERE id = ?").bind(status, now, body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/content/delete") {
    await env.DB.prepare("DELETE FROM content_items WHERE id = ?").bind(body.id).run();
    return json({ ok: true });
  }
  // ----- v3 (from Toothful CRM): lead pipeline, drafts -----
  if (path === "/api/admin/leads/add") {
    const name = String(body.name || "").trim();
    if (!name) return json({ error: "Name is required" }, 400);
    const r = await env.DB.prepare(
      "INSERT INTO leads (channel, external_id, name, phone, source, notes, stage, created_at, last_msg_at) VALUES ('manual', ?, ?, ?, ?, ?, 'new', ?, ?)"
    ).bind(crypto.randomUUID(), name, body.phone || null, body.source || null, body.notes || null, now, now).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }
  if (path === "/api/admin/leads/update") {
    if (!STAGES.includes(body.stage)) return json({ error: "bad stage" }, 400);
    await env.DB.prepare("UPDATE leads SET stage = ?, notes = ? WHERE id = ?").bind(body.stage, body.notes ?? null, body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/lead/draft") {
    const lead = await env.DB.prepare("SELECT * FROM leads WHERE id = ?").bind(body.id).first();
    if (!lead || !lead.draft_text) return json({ error: "No draft" }, 400);
    if (body.send) {
      const text = String(body.text || lead.draft_text);
      if (lead.channel === "messenger") {
        const r = await sendMessenger(env, lead.external_id, text);
        if (!r.ok) return json({ error: r.error }, 502);
      }
      await addMessage(env, lead.id, "assistant", text);
    }
    await env.DB.prepare("UPDATE leads SET draft_text = NULL WHERE id = ?").bind(lead.id).run();
    return json({ ok: true });
  }
  // ----- v3: progress check-ins -----
  if (path === "/api/admin/checkins/add") {
    const day = isDay(body.day) ? body.day : manilaDay(now);
    await env.DB.prepare("INSERT INTO checkins (client_id, day, weight, body_fat, waist, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(body.client_id, day, num(body.weight), num(body.body_fat), num(body.waist), body.notes || null, now).run();
    if (isDay(body.next_checkin)) await env.DB.prepare("UPDATE clients SET next_checkin = ? WHERE id = ?").bind(body.next_checkin, body.client_id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/checkins/delete") {
    await env.DB.prepare("DELETE FROM checkins WHERE id = ?").bind(body.id).run();
    return json({ ok: true });
  }
  // ----- v3: CSV client import -----
  if (path === "/api/admin/clients/import") {
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 1000) : [];
    const { results: have } = await env.DB.prepare("SELECT lower(name) AS n, COALESCE(phone, '') AS p FROM clients").all();
    const seen = new Set(have.map((h) => h.n + "|" + h.p));
    const stmts = [];
    let skipped = 0;
    for (const r of rows) {
      const name = String(r.name || "").trim().slice(0, 200);
      const phone = String(r.phone || "").trim().slice(0, 50);
      const key = name.toLowerCase() + "|" + phone;
      if (!name || seen.has(key)) { skipped++; continue; }
      seen.add(key);
      stmts.push(env.DB.prepare("INSERT INTO clients (name, phone, email, notes, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(name, phone || null, String(r.email || "").trim() || null, String(r.notes || "").trim() || null, now));
    }
    for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
    return json({ ok: true, added: stmts.length, skipped });
  }
  // ----- v3: inventory -----
  if (path === "/api/admin/inventory/save") {
    const name = String(body.name || "").trim();
    if (!name) return json({ error: "Enter an item name" }, 400);
    const vals = [name, body.category || null, num(body.reorder_level) ?? 0, isDay(body.expiry) ? body.expiry : null];
    if (body.id) await env.DB.prepare("UPDATE inventory SET name = ?, category = ?, reorder_level = ?, expiry = ? WHERE id = ?").bind(...vals, body.id).run();
    else await env.DB.prepare("INSERT INTO inventory (name, category, reorder_level, expiry, qty, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(...vals, num(body.qty) ?? 0, now).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/inventory/stock") {
    const change = num(body.change);
    if (!change) return json({ error: "Enter a number (e.g. 10 or -2)" }, 400);
    await env.DB.prepare("UPDATE inventory SET qty = MAX(qty + ?, 0) WHERE id = ?").bind(change, body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/inventory/archive") {
    await env.DB.prepare("UPDATE inventory SET archived = 1 WHERE id = ?").bind(body.id).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/run-reminders") {
    return json({ ok: true, sent: await sendReminders(env) });
  }
  return json({ error: "not found" }, 404);
}

// ---------- router ----------
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    await ensureSchema(env);

    if (path === "/" ) return Response.redirect(url.origin + "/admin", 302);
    if (path === "/admin") return html(ADMIN_HTML);
    // Website funnel: public landing page + lead form that feeds the Leads pipeline
    if (path === "/site" || path === "/api/site/lead") {
      const s = await getSettings(env);
      if (s.site_enabled !== "1") return new Response("Not found", { status: 404 });
      if (path === "/site") {
        const offer = s.site_offer.split("\n").map((x) => x.trim()).filter(Boolean).map((x) => "<li>" + escHtml(x) + "</li>").join("");
        const fill = { STUDIO: s.studio_name, HEADLINE: s.site_headline, SUB: s.site_subheadline, CTA: s.site_cta, THANKS: s.site_thanks };
        let page = SITE_HTML.replace("{{OFFER}}", offer);
        for (const [k, v] of Object.entries(fill)) page = page.replaceAll("{{" + k + "}}", escHtml(v));
        return html(page);
      }
      if (request.method !== "POST") return json({ error: "POST only" }, 405);
      const b = await request.json().catch(() => ({}));
      if (b.website) return json({ ok: true }); // hidden field filled = bot spam, ignore
      const name = String(b.name || "").trim().slice(0, 100), phone = String(b.phone || "").trim().slice(0, 30);
      if (!name || !phone) return json({ error: "Name and mobile number are required" }, 400);
      const email = String(b.email || "").trim().slice(0, 120), goal = String(b.goal || "").trim().slice(0, 500);
      const notes = [email && "Email: " + email, goal && "Goal: " + goal].filter(Boolean).join(" · ") || null;
      const now = Date.now();
      await env.DB.prepare(
        "INSERT INTO leads (channel, external_id, name, phone, source, notes, stage, created_at, last_msg_at) VALUES ('website', ?, ?, ?, 'Website', ?, 'new', ?, ?)"
      ).bind(crypto.randomUUID(), name, phone, notes, now, now).run();
      return json({ ok: true });
    }
    if (path === "/manifest.webmanifest") {
      const s = await getSettings(env);
      return new Response(JSON.stringify({
        name: s.studio_name + " CRM", short_name: s.studio_name.slice(0, 12), start_url: "/admin", display: "standalone",
        background_color: "#111827", theme_color: "#111827",
        icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
      }), { headers: { "content-type": "application/manifest+json" } });
    }
    if (path === "/icon.svg") return new Response(ICON_SVG, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } });
    if (path.startsWith("/api/admin/")) return adminApi(request, env, path);

    // Messenger webhook
    if (path === "/webhook" && request.method === "GET") {
      const ok = url.searchParams.get("hub.mode") === "subscribe" && env.FB_VERIFY_TOKEN &&
        url.searchParams.get("hub.verify_token") === env.FB_VERIFY_TOKEN;
      return ok ? new Response(url.searchParams.get("hub.challenge")) : new Response("forbidden", { status: 403 });
    }
    if (path === "/webhook" && request.method === "POST") {
      const raw = await request.text();
      if (!(await verifyMetaSignature(env, request, raw))) return new Response("bad signature", { status: 403 });
      let body;
      try { body = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
      ctx.waitUntil(handleWebhookEvent(env, body));
      return new Response("EVENT_RECEIVED");
    }

    // Web test chat (works like Messenger, for demos without a Page)
    if (path === "/chat" || path.startsWith("/api/chat")) {
      const s = await getSettings(env);
      if (s.web_chat_enabled !== "1") return new Response("Web chat is off", { status: 404 });
      if (path === "/chat") return html(CHAT_HTML.replaceAll("{{STUDIO}}", s.studio_name.replace(/[<>&"]/g, "")));
      const sid = (url.searchParams.get("sid") || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 64);
      if (!sid) return json({ error: "sid" }, 400);
      const lead = await getOrCreateLead(env, "web", sid);
      if (path === "/api/chat/send" && request.method === "POST") {
        const { text } = await request.json().catch(() => ({}));
        if (!text) return json({ error: "text" }, 400);
        await botReply(env, lead, text);
      }
      const msgs = (await env.DB.prepare("SELECT role, content FROM messages WHERE lead_id = ? ORDER BY id").bind(lead.id).all()).results;
      return json({ messages: msgs });
    }
    return new Response("Not found", { status: 404 });
  },

  async scheduled(event, env, ctx) {
    await ensureSchema(env);
    ctx.waitUntil(sendReminders(env));
  },
};
