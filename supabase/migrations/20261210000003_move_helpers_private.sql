-- Keep RLS helper functions out of the public REST API (/rest/v1/rpc).
create schema if not exists cp_private;
grant usage on schema cp_private to authenticated;
alter function public.cp_is_coach(uuid) set schema cp_private;
alter function public.cp_is_client(uuid) set schema cp_private;
alter function public.cp_client_workspaces() set schema cp_private;

create or replace function public.cp_client_confirm(sid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.coachpilot_sessions s set client_confirmed_at = now()
  where s.id = sid and cp_private.cp_is_client(s.client_id);
  if not found then raise exception 'Session not found'; end if;
end $$;

create or replace function public.cp_revoke_client(cid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare ws uuid;
begin
  select workspace_id into ws from public.coachpilot_clients where id = cid;
  if ws is null or not cp_private.cp_is_coach(ws) then raise exception 'Not allowed'; end if;
  update public.coachpilot_clients set access_status = 'revoked' where id = cid;
end $$;
revoke execute on function public.cp_client_confirm, public.cp_revoke_client from public, anon;
grant execute on function public.cp_client_confirm, public.cp_revoke_client to authenticated;
