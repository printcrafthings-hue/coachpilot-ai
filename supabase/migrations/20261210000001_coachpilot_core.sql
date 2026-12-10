-- CoachPilot AI · core schema (V0.7)
-- Multi-tenant: every row belongs to a workspace (one coaching business).
-- Coaches see only their workspace. Clients see only their own rows.
-- Coach-only health notes live in coachpilot_client_private, never readable by clients.

create extension if not exists pgcrypto;

-- ---------- Tables ----------
create table public.coachpilot_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text check (char_length(full_name) <= 120),
  is_platform_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.coachpilot_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  owner_id uuid not null references auth.users(id) on delete restrict,
  plan text not null default 'beta' check (plan in ('beta','free','essential','pro','business')),
  status text not null default 'active' check (status in ('active','suspended')),
  primary_color text default '#0CA458' check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  load_step numeric(4,2) not null default 2.5 check (load_step between 0.5 and 5),
  coach_mobile text check (char_length(coach_mobile) <= 40),
  coach_email text check (char_length(coach_email) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.coachpilot_memberships (
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','coach')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table public.coachpilot_clients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  name text not null check (char_length(name) between 1 and 100),
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  goal text check (char_length(goal) <= 200),
  level text check (char_length(level) <= 60),
  phase text check (char_length(phase) <= 60),
  days_per_week int not null default 3 check (days_per_week between 1 and 7),
  session_minutes int not null default 60 check (session_minutes between 10 and 180),
  training_age_months int not null default 0 check (training_age_months between 0 and 720),
  equipment text[] not null default '{}',
  start_date date not null default (now() at time zone 'Asia/Manila')::date,
  status text not null default 'active' check (status in ('active','archived')),
  access_status text not null default 'not_invited' check (access_status in ('not_invited','invited','active','revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.coachpilot_clients(workspace_id);
create index on public.coachpilot_clients(user_id);
create unique index coachpilot_clients_ws_email on public.coachpilot_clients(workspace_id, lower(email)) where email is not null;

-- Coach-only: health considerations, limitations, assessments, contact details.
create table public.coachpilot_client_private (
  client_id uuid primary key references public.coachpilot_clients(id) on delete cascade,
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  limitations text check (char_length(limitations) <= 2000),
  health_notes text check (char_length(health_notes) <= 4000),
  assessment text check (char_length(assessment) <= 4000),
  mobile text check (char_length(mobile) <= 40),
  updated_at timestamptz not null default now()
);

create table public.coachpilot_exercises (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.coachpilot_workspaces(id) on delete cascade, -- null = shared library
  name text not null check (char_length(name) <= 120),
  movement_pattern text not null check (movement_pattern in ('Squat','Hinge','Push','Pull','Single leg','Carry','Core')),
  equipment text[] not null default '{}',
  target_muscles text check (char_length(target_muscles) <= 200),
  tags text[] not null default '{}',          -- 'knee','back' = safe with those limitations
  gentle boolean not null default false,
  regression text, progression text,
  instructions text check (char_length(instructions) <= 2000),
  video_url text check (video_url is null or video_url ~ '^https://'),
  created_at timestamptz not null default now()
);
create unique index coachpilot_exercises_name on public.coachpilot_exercises(coalesce(workspace_id,'00000000-0000-0000-0000-000000000000'::uuid), lower(name));

create table public.coachpilot_programs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  block_number int not null check (block_number >= 1),
  start_date date not null,
  weeks int not null check (weeks between 1 and 16),
  status text not null default 'draft' check (status in ('draft','approved','archived')),
  plan jsonb not null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, block_number)
);
create index on public.coachpilot_programs(workspace_id);

create table public.coachpilot_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  service text not null default 'Home Service' check (service in ('Home Service','Online Coaching','Recovery Services')),
  session_date date not null,
  session_time time not null,
  status text not null default 'booked' check (status in ('booked','done','late-cancel','no-show','cancelled')),
  block_number int, week int, day_label text,
  day_type text check (day_type is null or day_type in ('progression','recovery','deload','return')),
  notes text check (char_length(notes) <= 1000),
  credit_charged boolean not null default false,
  client_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.coachpilot_sessions(workspace_id, session_date);
create index on public.coachpilot_sessions(client_id, session_date);

create table public.coachpilot_workout_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  session_id uuid not null references public.coachpilot_sessions(id) on delete cascade,
  exercise text not null check (char_length(exercise) <= 120),
  set_no int not null check (set_no between 1 and 20),
  weight_kg numeric(7,2) check (weight_kg between 0 and 1000),
  reps int check (reps between 0 and 600),
  rpe numeric(3,1) check (rpe between 1 and 10),
  rir int check (rir between 0 and 10),
  done boolean not null default false,
  logged_by uuid references auth.users(id) on delete set null,
  logged_at timestamptz not null default now(),
  unique (session_id, exercise, set_no)
);
create index on public.coachpilot_workout_logs(client_id, exercise);

create table public.coachpilot_check_ins (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  session_id uuid references public.coachpilot_sessions(id) on delete cascade,
  sleep int check (sleep between 1 and 5), energy int check (energy between 1 and 5),
  soreness int check (soreness between 1 and 5), stress int check (stress between 1 and 5),
  pain_note text check (char_length(pain_note) <= 1000),
  created_at timestamptz not null default now()
);
create index on public.coachpilot_check_ins(client_id, created_at desc);

create table public.coachpilot_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  service text not null default 'Home Service',
  change int not null check (change between -500 and 500 and change <> 0),
  reason text not null check (char_length(reason) between 1 and 250),
  session_id uuid references public.coachpilot_sessions(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.coachpilot_credit_ledger(client_id, service);

create table public.coachpilot_habits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.coachpilot_habit_logs (
  habit_id uuid not null references public.coachpilot_habits(id) on delete cascade,
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  log_date date not null,
  status smallint not null check (status in (1,2)), -- 1 done, 2 missed
  primary key (habit_id, log_date)
);

create table public.coachpilot_audit_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid,
  actor uuid,
  action text not null,
  table_name text not null,
  row_id text,
  at timestamptz not null default now()
);
create index on public.coachpilot_audit_logs(workspace_id, at desc);

-- ---------- Helper functions (security definer, fixed search_path) ----------
create or replace function public.cp_is_coach(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.coachpilot_memberships m
    join public.coachpilot_workspaces w on w.id = m.workspace_id
    where m.workspace_id = ws and m.user_id = (select auth.uid()) and w.status = 'active');
$$;

create or replace function public.cp_is_client(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.coachpilot_clients c
    where c.id = cid and c.user_id = (select auth.uid()) and c.access_status = 'active' and c.status = 'active');
$$;

create or replace function public.cp_client_workspaces() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.workspace_id from public.coachpilot_clients c
  where c.user_id = (select auth.uid()) and c.access_status = 'active';
$$;

-- A child row's workspace must match its client's workspace (blocks cross-tenant inserts).
create or replace function public.cp_check_client_ws() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.coachpilot_clients c where c.id = new.client_id and c.workspace_id = new.workspace_id) then
    raise exception 'Client does not belong to this workspace';
  end if;
  return new;
end $$;

-- Logs and check-ins must point at the same client's session; habit logs at the client's own habit.
create or replace function public.cp_check_session_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.session_id is not null and not exists(select 1 from public.coachpilot_sessions s
     where s.id = new.session_id and s.client_id = new.client_id) then
    raise exception 'Session does not belong to this client';
  end if;
  return new;
end $$;
create or replace function public.cp_check_habit_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.coachpilot_habits h where h.id = new.habit_id and h.client_id = new.client_id) then
    raise exception 'Habit does not belong to this client';
  end if;
  return new;
end $$;

create or replace function public.cp_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;

create or replace function public.cp_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  insert into public.coachpilot_audit_logs(workspace_id, actor, action, table_name, row_id)
  values (r.workspace_id, (select auth.uid()), tg_op, tg_table_name, r.id::text);
  return null;
end $$;

-- New auth user → profile; and link any pending client invitation for that email.
create or replace function public.cp_on_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.coachpilot_profiles(id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)))
  on conflict (id) do nothing;
  update public.coachpilot_clients set user_id = new.id, access_status = 'active'
  where lower(email) = lower(new.email) and access_status = 'invited' and user_id is null;
  return new;
end $$;
create trigger cp_on_auth_user_created after insert on auth.users
  for each row execute function public.cp_on_new_user();

-- Session credits: deduct one credit when a session becomes done / late-cancel / no-show,
-- restore it if the status changes back. Online Coaching uses subscriptions, not credits.
create or replace function public.cp_session_credits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare should_charge boolean;
begin
  should_charge := new.status in ('done','late-cancel','no-show') and new.service <> 'Online Coaching';
  if tg_op = 'INSERT' then
    new.credit_charged := false;
    return new;
  end if;
  if should_charge and not new.credit_charged then
    insert into public.coachpilot_credit_ledger(workspace_id, client_id, service, change, reason, session_id, created_by)
    values (new.workspace_id, new.client_id, new.service, -1, 'Session: '||new.status, new.id, (select auth.uid()));
    new.credit_charged := true;
  elsif not should_charge and new.credit_charged then
    insert into public.coachpilot_credit_ledger(workspace_id, client_id, service, change, reason, session_id, created_by)
    values (new.workspace_id, new.client_id, new.service, 1, 'Session credit restored', new.id, (select auth.uid()));
    new.credit_charged := false;
  end if;
  return new;
end $$;

-- ---------- Triggers ----------
create trigger cp_sessions_credit_ins before insert on public.coachpilot_sessions for each row execute function public.cp_session_credits();
create trigger cp_sessions_credit_upd before update of status, service on public.coachpilot_sessions for each row execute function public.cp_session_credits();
-- An insert can't charge (session id must exist first): charge in an after-insert pass.
create or replace function public.cp_session_credits_after_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('done','late-cancel','no-show') and new.service <> 'Online Coaching' then
    update public.coachpilot_sessions set status = status where id = new.id; -- fires the update trigger
  end if;
  return null;
end $$;
create trigger cp_sessions_credit_after_ins after insert on public.coachpilot_sessions for each row execute function public.cp_session_credits_after_insert();

do $$
declare t text;
begin
  foreach t in array array['coachpilot_client_private','coachpilot_programs','coachpilot_sessions','coachpilot_workout_logs',
    'coachpilot_check_ins','coachpilot_credit_ledger','coachpilot_habits','coachpilot_habit_logs'] loop
    execute format('create trigger cp_check_ws before insert or update on public.%I for each row execute function public.cp_check_client_ws()', t);
  end loop;
  foreach t in array array['coachpilot_workspaces','coachpilot_clients','coachpilot_programs','coachpilot_sessions'] loop
    execute format('create trigger cp_touch before update on public.%I for each row execute function public.cp_touch()', t);
  end loop;
  foreach t in array array['coachpilot_clients','coachpilot_programs','coachpilot_sessions','coachpilot_credit_ledger'] loop
    execute format('create trigger cp_audit after insert or update or delete on public.%I for each row execute function public.cp_audit()', t);
  end loop;
end $$;

create trigger cp_check_session before insert or update on public.coachpilot_workout_logs for each row execute function public.cp_check_session_owner();
create trigger cp_check_session before insert or update on public.coachpilot_check_ins for each row execute function public.cp_check_session_owner();
create trigger cp_check_habit before insert or update on public.coachpilot_habit_logs for each row execute function public.cp_check_habit_owner();

-- coachpilot_client_private has no id column; audit uses client_id instead.
create or replace function public.cp_audit_private() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  insert into public.coachpilot_audit_logs(workspace_id, actor, action, table_name, row_id)
  values (r.workspace_id, (select auth.uid()), tg_op, tg_table_name, r.client_id::text);
  return null;
end $$;
create trigger cp_audit after insert or update or delete on public.coachpilot_client_private for each row execute function public.cp_audit_private();

-- ---------- RPCs ----------
-- Create a coaching workspace; caller becomes owner.
create or replace function public.cp_create_workspace(ws_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare ws uuid; uid uuid := (select auth.uid());
begin
  if uid is null then raise exception 'Sign in first'; end if;
  if (select count(*) from public.coachpilot_memberships where user_id = uid and role = 'owner') >= 3 then
    raise exception 'Workspace limit reached';
  end if;
  insert into public.coachpilot_workspaces(name, owner_id) values (left(trim(ws_name),120), uid) returning id into ws;
  insert into public.coachpilot_memberships(workspace_id, user_id, role) values (ws, uid, 'owner');
  return ws;
end $$;

-- Client confirms attendance for their own session (does not change credits).
create or replace function public.cp_client_confirm(sid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.coachpilot_sessions s set client_confirmed_at = now()
  where s.id = sid and public.cp_is_client(s.client_id);
  if not found then raise exception 'Session not found'; end if;
end $$;

-- Coach marks a client as invited (the invite link itself is created by the invite-client Edge Function).
create or replace function public.cp_revoke_client(cid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare ws uuid;
begin
  select workspace_id into ws from public.coachpilot_clients where id = cid;
  if ws is null or not public.cp_is_coach(ws) then raise exception 'Not allowed'; end if;
  update public.coachpilot_clients set access_status = 'revoked' where id = cid;
end $$;

-- Credit balances per client and service.
create or replace view public.coachpilot_credit_balances with (security_invoker = true) as
  select workspace_id, client_id, service, sum(change)::int as balance
  from public.coachpilot_credit_ledger group by workspace_id, client_id, service;

revoke execute on function public.cp_check_session_owner, public.cp_check_habit_owner from public, anon, authenticated;
revoke execute on function public.cp_check_client_ws, public.cp_touch, public.cp_audit, public.cp_audit_private,
  public.cp_on_new_user, public.cp_session_credits, public.cp_session_credits_after_insert from public, anon, authenticated;
revoke execute on function public.cp_create_workspace, public.cp_client_confirm, public.cp_revoke_client,
  public.cp_is_coach, public.cp_is_client, public.cp_client_workspaces from public, anon;
grant execute on function public.cp_create_workspace, public.cp_client_confirm, public.cp_revoke_client,
  public.cp_is_coach, public.cp_is_client, public.cp_client_workspaces to authenticated;

-- ---------- Row Level Security ----------
alter table public.coachpilot_profiles enable row level security;
alter table public.coachpilot_workspaces enable row level security;
alter table public.coachpilot_memberships enable row level security;
alter table public.coachpilot_clients enable row level security;
alter table public.coachpilot_client_private enable row level security;
alter table public.coachpilot_exercises enable row level security;
alter table public.coachpilot_programs enable row level security;
alter table public.coachpilot_sessions enable row level security;
alter table public.coachpilot_workout_logs enable row level security;
alter table public.coachpilot_check_ins enable row level security;
alter table public.coachpilot_credit_ledger enable row level security;
alter table public.coachpilot_habits enable row level security;
alter table public.coachpilot_habit_logs enable row level security;
alter table public.coachpilot_audit_logs enable row level security;

revoke all on all tables in schema public from anon;

create policy "own profile" on public.coachpilot_profiles for select to authenticated using (id = (select auth.uid()));
create policy "update own profile" on public.coachpilot_profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()) and is_platform_admin = false);

create policy "members and clients read workspace" on public.coachpilot_workspaces for select to authenticated
  using (public.cp_is_coach(id) or id in (select public.cp_client_workspaces()));
create policy "owner updates workspace" on public.coachpilot_workspaces for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "coaches read memberships" on public.coachpilot_memberships for select to authenticated
  using (user_id = (select auth.uid()) or public.cp_is_coach(workspace_id));

create policy "coach manages clients" on public.coachpilot_clients for all to authenticated
  using (public.cp_is_coach(workspace_id)) with check (public.cp_is_coach(workspace_id));
create policy "client reads own record" on public.coachpilot_clients for select to authenticated
  using (user_id = (select auth.uid()) and access_status = 'active');

create policy "coach only private notes" on public.coachpilot_client_private for all to authenticated
  using (public.cp_is_coach(workspace_id)) with check (public.cp_is_coach(workspace_id));

create policy "read exercise library" on public.coachpilot_exercises for select to authenticated
  using (workspace_id is null or public.cp_is_coach(workspace_id) or workspace_id in (select public.cp_client_workspaces()));
create policy "coach writes workspace exercises" on public.coachpilot_exercises for all to authenticated
  using (workspace_id is not null and public.cp_is_coach(workspace_id)) with check (workspace_id is not null and public.cp_is_coach(workspace_id));

create policy "coach manages programs" on public.coachpilot_programs for all to authenticated
  using (public.cp_is_coach(workspace_id)) with check (public.cp_is_coach(workspace_id));
create policy "client reads approved programs" on public.coachpilot_programs for select to authenticated
  using (status = 'approved' and public.cp_is_client(client_id));

create policy "coach manages sessions" on public.coachpilot_sessions for all to authenticated
  using (public.cp_is_coach(workspace_id)) with check (public.cp_is_coach(workspace_id));
create policy "client reads own sessions" on public.coachpilot_sessions for select to authenticated
  using (public.cp_is_client(client_id));

create policy "coach manages logs" on public.coachpilot_workout_logs for all to authenticated
  using (public.cp_is_coach(workspace_id)) with check (public.cp_is_coach(workspace_id));
create policy "client manages own logs" on public.coachpilot_workout_logs for all to authenticated
  using (public.cp_is_client(client_id)) with check (public.cp_is_client(client_id));

create policy "coach manages check-ins" on public.coachpilot_check_ins for all to authenticated
  using (public.cp_is_coach(workspace_id)) with check (public.cp_is_coach(workspace_id));
create policy "client manages own check-ins" on public.coachpilot_check_ins for all to authenticated
  using (public.cp_is_client(client_id)) with check (public.cp_is_client(client_id));

create policy "coach manages credits" on public.coachpilot_credit_ledger for all to authenticated
  using (public.cp_is_coach(workspace_id)) with check (public.cp_is_coach(workspace_id));
create policy "client reads own credits" on public.coachpilot_credit_ledger for select to authenticated
  using (public.cp_is_client(client_id));

create policy "coach manages habits" on public.coachpilot_habits for all to authenticated
  using (public.cp_is_coach(workspace_id)) with check (public.cp_is_coach(workspace_id));
create policy "client reads own habits" on public.coachpilot_habits for select to authenticated
  using (public.cp_is_client(client_id));

create policy "coach reads habit logs" on public.coachpilot_habit_logs for all to authenticated
  using (public.cp_is_coach(workspace_id)) with check (public.cp_is_coach(workspace_id));
create policy "client manages own habit logs" on public.coachpilot_habit_logs for all to authenticated
  using (public.cp_is_client(client_id)) with check (public.cp_is_client(client_id));

create policy "coach reads audit log" on public.coachpilot_audit_logs for select to authenticated
  using (public.cp_is_coach(workspace_id));
