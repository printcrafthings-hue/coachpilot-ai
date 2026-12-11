// CoachPilot · ai-coach
// Coach-only AI assistant: workout adjustments and food photo/text calorie estimates.
// Each workspace connects its OWN AI key (Claude, OpenAI or Gemini). The key lives in
// Supabase Vault and is read here, server-side, with the service role. It never reaches
// the browser. Only coaches of the client's workspace can call this, and only for their
// own clients. Every call is counted against the workspace's daily limit.
import { createClient } from "npm:@supabase/supabase-js@2.47.10";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f-]{36}$/i;
const clip = (v: unknown, n: number) => String(v ?? "").slice(0, n);

const STANDARD = `Programming standard (follow strictly):
- Base decisions on NSCA, ACSM and NASM evidence-based guidelines. Warm-up: general + specific (RAMP).
- Strength: 3-6 reps at 80-90% 1RM, 2-5 sets, 2-5 min rest. Hypertrophy: 6-12 reps, 3-4 sets, 60-120 s rest. Muscular endurance: 12-20 reps, 2-3 sets, 30-60 s rest.
- Prescribe intensity with RPE / reps in reserve (RIR). Beginners and returning clients: RPE 6-7. Progress load 2-5% (upper) or 5-10% (lower) only when all reps are hit at target RPE (double progression).
- Weekly sets per muscle: 10-20 for trained clients, 6-10 for beginners. Balance push/pull, knee/hip dominant.
- Pain, injury or low back history: choose supported or pain-free variations, reduce load/range, never diagnose; tell the coach to refer to a physician or physical therapist for red flags (numbness, sharp or worsening pain, swelling, pain at rest).
- Respect the client's equipment, session length and days per week. Keep sessions to 5-8 exercises.
- Older adults and women 40+: include balance, bone-loading (progressive resistance, impact only if cleared) and adequate recovery.`;

function workoutSystem(ctx: string) {
  return `You are CoachPilot AI, an expert strength and conditioning assistant for a certified fitness coach in the Philippines.
You talk to the COACH (not the client). The coach may write in English or Taglish; reply in the same style, short and practical.
${STANDARD}

Client context (private, from the coach's records):
${ctx}

Reply with ONLY a JSON object, no markdown:
{"reply": "your answer to the coach (max 120 words, plain text, may use short line breaks)",
 "proposal": null OR {"day_label": "existing day label to replace (e.g. Day 1) or a new label", "focus": "short focus", "methodNote": "1-2 sentence coaching note",
   "exercises": [{"exercise": "name", "movementPattern": "Squat|Hinge|Push|Pull|Single leg|Carry|Core|Mobility", "equipment": "comma list", "sets": 3, "repMin": 8, "repMax": 12, "rest": 90, "targetRpe": 7, "timed": false, "method": "e.g. Per side, Superset A, or empty", "instructions": "one-sentence form cue", "regression": "easier option", "progression": "harder option"}]}}
Only include "proposal" when the coach asks for a new or adjusted workout; otherwise null. A proposal must be the COMPLETE list of exercises for that day.`;
}

function nutritionSystem(ctx: string) {
  return `You are CoachPilot AI, a nutrition estimation assistant for a certified fitness and nutrition coach in the Philippines.
Estimate calories and macros from the food description and/or photo. Know Filipino dishes and typical home and carinderia portions (1 cup cooked rice about 200 kcal). Use USDA and Philippine FNRI food composition values.
State assumptions in portions. Never give medical advice. If something is unclear (portion, cooking oil, sauce, sugar), make a reasonable best guess and add up to 2 short questions.
Client context: ${ctx}

Reply with ONLY a JSON object, no markdown:
{"reply": "one short sentence on what you estimated",
 "meal": {"title": "short meal name", "confidence": 0-100,
   "items": [{"name": "food", "portion": "e.g. 1 cup", "calories": 0, "protein_g": 0, "carbs_g": 0, "fat_g": 0}],
   "totals": {"calories": 0, "protein_g": 0, "carbs_g": 0, "fat_g": 0},
   "questions": ["optional question"]}}
Totals must equal the sum of the items. Whole numbers for calories, one decimal for grams.`;
}

type Msg = { role: "user" | "assistant"; content: string };

async function callAI(provider: string, model: string, key: string, system: string, msgs: Msg[], image: string | null) {
  const last = msgs.length - 1;
  if (provider === "anthropic") {
    const messages = msgs.map((m, i) => ({
      role: m.role,
      content: i === last && image
        ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } }, { type: "text", text: m.content || "Estimate this meal." }]
        : m.content,
    }));
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 2500, system, messages }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d?.error?.message || "AI request failed (" + r.status + ")");
    return (d.content || []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
  }
  if (provider === "openai") {
    const messages = [{ role: "system", content: system }, ...msgs.map((m, i) => ({
      role: m.role,
      content: i === last && image
        ? [{ type: "text", text: m.content || "Estimate this meal." }, { type: "image_url", image_url: { url: "data:image/jpeg;base64," + image } }]
        : m.content,
    }))];
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "content-type": "application/json" },
      body: JSON.stringify({ model, messages, response_format: { type: "json_object" } }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d?.error?.message || "AI request failed (" + r.status + ")");
    return d.choices?.[0]?.message?.content || "";
  }
  // gemini
  const contents = msgs.map((m, i) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: i === last && image ? [{ text: m.content || "Estimate this meal." }, { inline_data: { mime_type: "image/jpeg", data: image } }] : [{ text: m.content }],
  }));
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { responseMimeType: "application/json" } }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d?.error?.message || "AI request failed (" + r.status + ")");
  return (d.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || "").join("");
}

function parseJSON(text: string) {
  const s = text.indexOf("{"), e = text.lastIndexOf("}");
  if (s < 0 || e <= s) return { reply: text.trim().slice(0, 2000) };
  try { return JSON.parse(text.slice(s, e + 1)); } catch { return { reply: text.trim().slice(0, 2000) }; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let usage: { workspace_id: string; user_id: string; client_id: string; mode: string } | null = null;
  try {
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: caller, error: callerError } = await admin.auth.getUser(token);
    if (callerError || !caller?.user) return json({ error: "Sign in again." }, 401);

    const body = await req.json();
    const mode = body.mode === "nutrition" ? "nutrition" : "workout";
    const clientId = String(body.client_id || "");
    if (!UUID.test(clientId)) return json({ error: "Pick a client first." }, 400);
    const raw: unknown[] = Array.isArray(body.messages) ? body.messages.slice(-12) : [];
    const msgs: Msg[] = raw.map((m) => {
      const o = m as { role?: string; content?: unknown };
      return { role: o.role === "assistant" ? "assistant" : "user", content: clip(o.content, 3000) } as Msg;
    }).filter((m) => m.content);
    if (!msgs.length || msgs[msgs.length - 1].role !== "user") return json({ error: "Type a message." }, 400);
    let image: string | null = null;
    if (typeof body.image === "string" && body.image) {
      if (body.image.length > 2_000_000 || !/^[A-Za-z0-9+/=]+$/.test(body.image)) return json({ error: "Photo is too large. Try again." }, 400);
      image = body.image;
    }

    const { data: client } = await admin.from("coachpilot_clients")
      .select("id, workspace_id, name, goal, level, phase, days_per_week, session_minutes, training_age_months, equipment, status").eq("id", clientId).maybeSingle();
    if (!client) return json({ error: "Client not found." }, 404);
    const { data: member } = await admin.from("coachpilot_memberships").select("role")
      .eq("workspace_id", client.workspace_id).eq("user_id", caller.user.id).maybeSingle();
    if (!member) return json({ error: "Only the coach can use the AI assistant." }, 403);
    const ws = client.workspace_id;

    const { data: keyRows } = await admin.rpc("cp_ai_key_for_service", { ws });
    const k = Array.isArray(keyRows) ? keyRows[0] : null;
    if (!k?.api_key) return json({ error: "Connect your AI key first in Settings → AI assistant.", needsKey: true }, 400);
    const since = new Date(Date.now() - 86400000).toISOString();
    const { count } = await admin.from("coachpilot_ai_usage").select("id", { count: "exact", head: true }).eq("workspace_id", ws).gte("created_at", since);
    if ((count || 0) >= k.daily_limit) return json({ error: "Daily AI limit reached (" + k.daily_limit + "). Change it in Settings." }, 429);
    usage = { workspace_id: ws, user_id: caller.user.id, client_id: clientId, mode };

    // Context, all scoped to this one client.
    const first = String(client.name || "Client").split(/\s+/)[0];
    const [priv, progs, sess, logs, lifts, targets] = await Promise.all([
      admin.from("coachpilot_client_private").select("limitations, health_notes").eq("client_id", clientId).maybeSingle(),
      admin.from("coachpilot_programs").select("block_number, status, plan").eq("client_id", clientId).order("block_number", { ascending: false }).limit(1),
      admin.from("coachpilot_sessions").select("session_date, day_label, day_type, status, notes").eq("client_id", clientId).order("session_date", { ascending: false }).limit(10),
      admin.from("coachpilot_workout_logs").select("exercise, set_no, weight_kg, reps, rpe, logged_at").eq("client_id", clientId).order("logged_at", { ascending: false }).limit(40),
      admin.from("coachpilot_historical_lifts").select("lift_date, exercise, weight_kg, reps, sets").eq("client_id", clientId).order("lift_date", { ascending: false }).limit(15),
      admin.from("coachpilot_nutrition_targets").select("calories, protein_g, carbs_g, fat_g, note").eq("client_id", clientId).maybeSingle(),
    ]);
    const plan = progs.data?.[0]?.plan as { days?: { label: string; focus: string; exercises?: { exercise: string; sets: number; repMin: number; repMax: number; targetRpe?: number; method?: string }[] }[] } | undefined;
    const lines = [
      `Name: ${first}. Goal: ${client.goal || "-"}. Level: ${client.level || "-"}. Phase: ${client.phase || "-"}.`,
      `Schedule: ${client.days_per_week || "?"} days/week, ${client.session_minutes || 60} min. Equipment: ${(client.equipment || []).join(", ") || "-"}.`,
      priv.data?.limitations ? "Limitations/injuries: " + clip(priv.data.limitations, 500) : "",
      priv.data?.health_notes ? "Health notes: " + clip(priv.data.health_notes, 500) : "",
      plan?.days?.length ? "Current program:\n" + plan.days.map((d) => `- ${d.label} (${d.focus}): ` + (d.exercises || []).map((e) => `${e.exercise} ${e.sets}x${e.repMin}-${e.repMax}${e.targetRpe ? " @RPE" + e.targetRpe : ""}${e.method ? " (" + e.method + ")" : ""}`).join("; ")).join("\n") : "No program yet.",
      sess.data?.length ? "Recent sessions (newest first):\n" + sess.data.map((s) => `- ${s.session_date} ${s.status} ${s.day_label || ""} ${s.day_type || ""} ${clip(s.notes, 160)}`).join("\n") : "",
      logs.data?.length ? "Recent logged sets: " + logs.data.map((l) => `${String(l.logged_at).slice(0, 10)} ${l.exercise} ${l.weight_kg ?? "BW"}kg x${l.reps ?? "?"}${l.rpe ? " RPE" + l.rpe : ""}`).join("; ") : "",
      lifts.data?.length ? "Past lifts: " + lifts.data.map((l) => `${l.lift_date} ${l.exercise} ${l.weight_kg}kg ${l.sets || 1}x${l.reps}`).join("; ") : "",
      targets.data ? `Nutrition targets: ${targets.data.calories || "?"} kcal, P ${targets.data.protein_g || "?"} g, C ${targets.data.carbs_g || "?"} g, F ${targets.data.fat_g || "?"} g.` : "",
      "Today (Manila): " + new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
    ].filter(Boolean).join("\n");

    const nutriCtx = lines.split("\n").filter((x) => /^(Name|Limitations|Health|Nutrition)/.test(x)).join(" ");
    const system = mode === "nutrition" ? nutritionSystem(nutriCtx) : workoutSystem(lines);
    const text = await callAI(k.provider, k.model, k.api_key, system, msgs, mode === "nutrition" ? image : null);
    await admin.from("coachpilot_ai_usage").insert({ ...usage, ok: true });
    const out = parseJSON(text);
    return json({ reply: clip(out.reply, 2000), proposal: mode === "workout" ? out.proposal ?? null : null, meal: mode === "nutrition" ? out.meal ?? null : null, provider: k.provider });
  } catch (e) {
    if (usage) await admin.from("coachpilot_ai_usage").insert({ ...usage, ok: false });
    const m = e instanceof Error ? e.message : "AI request failed.";
    return json({ error: /api key|x-api-key|authentication|unauthorized|invalid.*key/i.test(m) ? "Your AI key was rejected. Check it in Settings → AI assistant." : clip(m, 300) }, 502);
  }
});
