alter table public.coachpilot_workout_logs
  add column unit text not null default 'kg' check (unit in ('kg','lb','bw')),
  add column weight_entered numeric(7,2) check (weight_entered between 0 and 2000);
alter table public.coachpilot_sessions
  add column started_at timestamptz,
  add column finished_at timestamptz,
  add column meta jsonb not null default '{}'::jsonb check (pg_column_size(meta) < 20000);

-- Coach or the session's own client can start/finish the workout timer and save workout notes,
-- warm-up/cool-down ticks and unit choices. Nothing else on the session can change here.
create or replace function public.cp_session_meta(sid uuid, p_start timestamptz default null, p_finish timestamptz default null, p_meta jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  select * into s from public.coachpilot_sessions where id = sid;
  if s.id is null or not (cp_private.cp_is_coach(s.workspace_id) or cp_private.cp_is_client(s.client_id)) then raise exception 'Not allowed'; end if;
  if p_meta is not null and jsonb_typeof(p_meta) <> 'object' then raise exception 'Bad data'; end if;
  update public.coachpilot_sessions set
    started_at = coalesce(started_at, p_start),
    finished_at = coalesce(p_finish, finished_at),
    meta = case when p_meta is null then meta else meta || p_meta end
  where id = sid;
  return (select jsonb_build_object('started_at', started_at, 'finished_at', finished_at, 'meta', meta) from public.coachpilot_sessions where id = sid);
end $$;
revoke execute on function public.cp_session_meta from public, anon;
grant execute on function public.cp_session_meta to authenticated;
