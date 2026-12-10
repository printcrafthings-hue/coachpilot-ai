// CoachPilot · invite-client
// A coach gets a one-time login link for one of their clients, or sets the client's
// temporary password. Runs server-side: the service-role key never reaches the browser.
//
// Safety rule: a coach may only act on an auth account that is NEW (created here)
// or ALREADY LINKED to this exact client, and never on an account that belongs to a
// coach or to a client of another workspace. This blocks account takeover by adding
// someone else's email as a "client".
import { createClient } from "npm:@supabase/supabase-js@2.47.10";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: caller, error: callerError } = await admin.auth.getUser(token);
    if (callerError || !caller?.user) return json({ error: "Sign in again." }, 401);

    const { client_id, redirect_to, password } = await req.json();
    if (typeof client_id !== "string" || !/^[0-9a-f-]{36}$/i.test(client_id)) return json({ error: "Invalid client." }, 400);
    let redirectTo: string | undefined;
    try { const u = new URL(String(redirect_to)); if (u.protocol === "https:" || u.hostname === "localhost") redirectTo = u.origin + u.pathname; } catch { /* ignore */ }

    const { data: client } = await admin.from("coachpilot_clients").select("id, workspace_id, email, user_id, status").eq("id", client_id).maybeSingle();
    if (!client) return json({ error: "Client not found." }, 404);
    const { data: member } = await admin.from("coachpilot_memberships").select("role")
      .eq("workspace_id", client.workspace_id).eq("user_id", caller.user.id).maybeSingle();
    if (!member) return json({ error: "Not allowed." }, 403);
    if (client.status !== "active") return json({ error: "Activate this client first." }, 400);
    if (!client.email) return json({ error: "Add the client's email first." }, 400);
    const email = String(client.email).toLowerCase();
    const wantsPassword = typeof password === "string" && password.length > 0;
    if (wantsPassword && (password.length < 8 || password.length > 72)) return json({ error: "Password must be 8 to 72 characters." }, 400);

    // Find an existing auth account with this email.
    let existingId: string | null = null;
    for (let page = 1; page <= 10 && !existingId; page++) {
      const { data: list, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (error) return json({ error: error.message }, 500);
      existingId = list.users.find((u) => (u.email || "").toLowerCase() === email)?.id || null;
      if (list.users.length < 200) break;
    }

    if (existingId) {
      if (client.user_id !== existingId) {
        return json({ error: "This email already has a CoachPilot account that isn't linked to this client. Use a different email for this client." }, 409);
      }
      const { data: coachOf } = await admin.from("coachpilot_memberships").select("workspace_id").eq("user_id", existingId).limit(1);
      const { data: elsewhere } = await admin.from("coachpilot_clients").select("id").eq("user_id", existingId).neq("workspace_id", client.workspace_id).limit(1);
      if ((coachOf && coachOf.length) || (elsewhere && elsewhere.length)) {
        return json({ error: "This account is also used in another workspace, so only its owner can change its login." }, 409);
      }
    }

    let link = "";
    if (wantsPassword) {
      if (existingId) {
        const upd = await admin.auth.admin.updateUserById(existingId, { password, email_confirm: true });
        if (upd.error) return json({ error: upd.error.message }, 400);
      } else {
        const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
        if (created.error) return json({ error: created.error.message }, 400);
        existingId = created.data.user.id;
      }
    } else if (existingId) {
      const magic = await admin.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo } });
      if (magic.error) return json({ error: magic.error.message }, 400);
      link = magic.data.properties.action_link;
    } else {
      const invite = await admin.auth.admin.generateLink({ type: "invite", email, options: { redirectTo } });
      if (invite.error) return json({ error: invite.error.message }, 400);
      link = invite.data.properties.action_link;
      existingId = invite.data.user.id;
    }

    await admin.from("coachpilot_clients").update({ user_id: existingId, access_status: "active" }).eq("id", client.id);
    await admin.from("coachpilot_audit_logs").insert({ workspace_id: client.workspace_id, actor: caller.user.id, action: wantsPassword ? "SET_PASSWORD" : "INVITE", table_name: "coachpilot_clients", row_id: client.id });
    return json(wantsPassword ? { ok: true, email } : { link });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Request failed." }, 500);
  }
});
