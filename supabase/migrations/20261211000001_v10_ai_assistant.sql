-- V0.10 · Coach AI assistant (bring your own AI key per workspace).
-- The API key is stored encrypted in Supabase Vault. No browser role can read it back:
-- only the server-side edge function (service_role) can, through cp_ai_key_for_service().

create table public.coachpilot_ai_settings (
  workspace_id uuid primary key references public.coachpilot_workspaces(id) on delete cascade,
  provider text not null default 'anthropic' check (provider in ('anthropic','openai','gemini')),
  model text not null default 'claude-sonnet-5-5' check (char_length(model) between 2 and 80),
  secret_id uuid,
  key_hint text check (char_length(key_hint) <= 12),
  daily_limit int not null default 150 check (daily_limit between 1 and 2000),
  updated_at timestamptz not null default now()
);
alter table public.coachpilot_ai_settings enable row level security;
create policy "coaches read ai settings" on public.coachpilot_ai_settings for select to authenticated using (cp_private.cp_is_coach(workspace_id));
revoke all on public.coachpilot_ai_settings from anon;
revoke all on public.coachpilot_ai_settings from authenticated;
grant select (workspace_id, provider, model, key_hint, daily_limit, updated_at) on public.coachpilot_ai_settings to authenticated;

create table public.coachpilot_ai_usage (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  user_id uuid not null,
  client_id uuid references public.coachpilot_clients(id) on delete set null,
  mode text not null check (mode in ('workout','nutrition')),
  ok boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.coachpilot_ai_usage(workspace_id, created_at);
alter table public.coachpilot_ai_usage enable row level security;
create policy "coaches read ai usage" on public.coachpilot_ai_usage for select to authenticated using (cp_private.cp_is_coach(workspace_id));
revoke all on public.coachpilot_ai_usage from anon;
revoke insert, update, delete on public.coachpilot_ai_usage from authenticated;

-- Owner saves or replaces the key. The key is never returned.
create or replace function public.cp_set_ai_key(ws uuid, p_provider text, p_model text, p_key text, p_daily_limit int default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare cur public.coachpilot_ai_settings; sid uuid; k text := nullif(btrim(coalesce(p_key, '')), '');
begin
  if not exists (select 1 from public.coachpilot_memberships m join public.coachpilot_workspaces w on w.id = m.workspace_id
                 where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = 'owner' and w.status = 'active') then
    raise exception 'Only the workspace owner can change the AI key.';
  end if;
  if p_provider not in ('anthropic','openai','gemini') then raise exception 'Unknown AI provider.'; end if;
  if k is not null and (char_length(k) < 20 or char_length(k) > 300 or k ~ '\s') then raise exception 'That does not look like an API key.'; end if;
  select * into cur from public.coachpilot_ai_settings where workspace_id = ws;
  sid := cur.secret_id;
  if k is not null then
    if sid is null then sid := vault.create_secret(k, 'coachpilot_ai_' || ws::text, 'CoachPilot AI key');
    else perform vault.update_secret(sid, k); end if;
  elsif sid is null then raise exception 'Paste your API key.';
  end if;
  insert into public.coachpilot_ai_settings as s (workspace_id, provider, model, secret_id, key_hint, daily_limit, updated_at)
  values (ws, p_provider, coalesce(nullif(btrim(p_model), ''), 'claude-sonnet-5-5'), sid, case when k is not null then '…' || right(k, 4) else cur.key_hint end, coalesce(p_daily_limit, cur.daily_limit, 150), now())
  on conflict (workspace_id) do update set provider = excluded.provider, model = excluded.model, secret_id = excluded.secret_id,
    key_hint = excluded.key_hint, daily_limit = excluded.daily_limit, updated_at = now();
  return jsonb_build_object('provider', p_provider, 'key_hint', (select key_hint from public.coachpilot_ai_settings where workspace_id = ws));
end $$;

create or replace function public.cp_clear_ai_key(ws uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if not exists (select 1 from public.coachpilot_memberships m where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = 'owner') then
    raise exception 'Only the workspace owner can remove the AI key.';
  end if;
  select secret_id into sid from public.coachpilot_ai_settings where workspace_id = ws;
  delete from public.coachpilot_ai_settings where workspace_id = ws;
  if sid is not null then delete from vault.secrets where id = sid; end if;
end $$;

-- Server only: returns the decrypted key for the edge function.
create or replace function public.cp_ai_key_for_service(ws uuid)
returns table(provider text, model text, api_key text, daily_limit int) language sql security definer set search_path = '' as $$
  select s.provider, s.model, d.decrypted_secret, s.daily_limit
  from public.coachpilot_ai_settings s join vault.decrypted_secrets d on d.id = s.secret_id
  where s.workspace_id = ws;
$$;

revoke all on function public.cp_set_ai_key(uuid, text, text, text, int) from public, anon;
grant execute on function public.cp_set_ai_key(uuid, text, text, text, int) to authenticated;
revoke all on function public.cp_clear_ai_key(uuid) from public, anon;
grant execute on function public.cp_clear_ai_key(uuid) to authenticated;
revoke all on function public.cp_ai_key_for_service(uuid) from public, anon, authenticated;
grant execute on function public.cp_ai_key_for_service(uuid) to service_role;
