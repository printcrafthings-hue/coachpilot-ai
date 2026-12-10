// CoachPilot · invite-client
// A coach asks for a one-time login link for one of their clients.
// The link is returned to the coach to send by Messenger / Viber / SMS / email.
// Runs server-side: the service-role key never reaches the browser.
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
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

    // Who is calling?
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: caller, error: callerError } = await admin.auth.getUser(token);
    if (callerError || !caller?.user) return json({ error: "Sign in again." }, 401);

    const { client_id, redirect_to } = await req.json();
    if (typeof client_id !== "string" || !/^[0-9a-f-]{36}$/i.test(client_id)) return json({ error: "Invalid client." }, 400);
    let redirectTo: string | undefined;
    try { const u = new URL(String(redirect_to)); if (u.protocol === "https:" || u.hostname === "localhost") redirectTo = u.origin + u.pathname; } catch { /* ignore */ }

    const { data: client } = await admin.from("coachpilot_clients").select("id, workspace_id, email, user_id, status").eq("id", client_id).maybeSingle();
    if (!client) return json({ error: "Client not found." }, 404);

    // The caller must be a coach in the client's workspace.
    const { data: member } = await admin.from("coachpilot_memberships").select("role")
      .eq("workspace_id", client.workspace_id).eq("user_id", caller.user.id).maybeSingle();
    if (!member) return json({ error: "Not allowed." }, 403);
    if (client.status !== "active") return json({ error: "Activate this client first." }, 400);
    if (!client.email) return json({ error: "Add the client's email first." }, 400);

    const email = String(client.email).toLowerCase();
    // Mark as invited so the signup trigger can link the new account.
    await admin.from("coachpilot_clients").update({ access_status: "invited", user_id: null }).eq("id", client.id);

    let link = "";
    const invite = await admin.auth.admin.generateLink({ type: "invite", email, options: { redirectTo } });
    if (!invite.error) {
      link = invite.data.properties.action_link;
    } else {
      // Existing account: send a sign-in link and link the account now.
      const magic = await admin.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo } });
      if (magic.error) return json({ error: magic.error.message }, 400);
      link = magic.data.properties.action_link;
      await admin.from("coachpilot_clients").update({ user_id: magic.data.user.id, access_status: "active" }).eq("id", client.id);
    }
    await admin.from("coachpilot_audit_logs").insert({ workspace_id: client.workspace_id, actor: caller.user.id, action: "INVITE", table_name: "coachpilot_clients", row_id: client.id });
    return json({ link });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Invite failed." }, 500);
  }
});
