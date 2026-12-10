-- CoachPilot V0.8 · Everfit-style tracking: past lifts, body metrics, progress photos,
-- weekly check-ins, coach–client chat, nutrition, client self-started workouts.

-- Historical / manual lift records (e.g. lifts from before CoachPilot).
create table public.coachpilot_historical_lifts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  lift_date date not null,
  exercise text not null check (char_length(exercise) between 1 and 120),
  weight_kg numeric(7,2) check (weight_kg between 0 and 1000),
  reps int check (reps between 0 and 600),
  sets int check (sets between 1 and 20),
  entered_unit text not null default 'kg' check (entered_unit in ('kg','lb','bw')),
  note text check (char_length(note) <= 300),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.coachpilot_historical_lifts(client_id, exercise);

create table public.coachpilot_body_metrics (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  measured_on date not null,
  weight_kg numeric(5,2) check (weight_kg between 20 and 400),
  body_fat_pct numeric(4,1) check (body_fat_pct between 2 and 75),
  waist_cm numeric(5,1) check (waist_cm between 20 and 300), hip_cm numeric(5,1) check (hip_cm between 20 and 300),
  chest_cm numeric(5,1) check (chest_cm between 20 and 300), arm_cm numeric(5,1) check (arm_cm between 5 and 120),
  thigh_cm numeric(5,1) check (thigh_cm between 10 and 150), neck_cm numeric(5,1) check (neck_cm between 10 and 100),
  calf_cm numeric(5,1) check (calf_cm between 10 and 100),
  note text check (char_length(note) <= 300),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.coachpilot_body_metrics(client_id, measured_on);

create table public.coachpilot_progress_photos (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  taken_on date not null,
  pose text not null default 'front' check (pose in ('front','side','back','other')),
  storage_path text not null unique,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.coachpilot_progress_photos(client_id, taken_on);

create table public.coachpilot_weekly_checkins (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  week_start date not null,
  weight_kg numeric(5,2) check (weight_kg between 20 and 400),
  energy int check (energy between 1 and 5), sleep int check (sleep between 1 and 5),
  stress int check (stress between 1 and 5), hunger int check (hunger between 1 and 5),
  training_adherence int check (training_adherence between 0 and 100),
  nutrition_adherence int check (nutrition_adherence between 0 and 100),
  wins text check (char_length(wins) <= 1000), struggles text check (char_length(struggles) <= 1000),
  questions text check (char_length(questions) <= 1000),
  coach_feedback text check (char_length(coach_feedback) <= 2000),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (client_id, week_start)
);

create table public.coachpilot_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  from_coach boolean not null,
  body text not null check (char_length(body) between 1 and 2000),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.coachpilot_messages(client_id, created_at);

create table public.coachpilot_nutrition_targets (
  client_id uuid primary key references public.coachpilot_clients(id) on delete cascade,
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  calories int check (calories between 800 and 6000),
  protein_g int check (protein_g between 0 and 400), carbs_g int check (carbs_g between 0 and 900), fat_g int check (fat_g between 0 and 300),
  water_ml int check (water_ml between 0 and 8000),
  note text check (char_length(note) <= 500),
  updated_at timestamptz not null default now()
);

create table public.coachpilot_nutrition_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.coachpilot_workspaces(id) on delete cascade,
  client_id uuid not null references public.coachpilot_clients(id) on delete cascade,
  log_date date not null,
  meal text not null default 'Meal' check (char_length(meal) <= 40),
  description text check (char_length(description) <= 300),
  calories int check (calories between 0 and 5000),
  protein_g numeric(5,1) check (protein_g between 0 and 400), carbs_g numeric(5,1) check (carbs_g between 0 and 900), fat_g numeric(5,1) check (fat_g between 0 and 300),
  water_ml int check (water_ml between 0 and 5000),
  created_at timestamptz not null default now()
);
create index on public.coachpilot_nutrition_logs(client_id, log_date);

-- Same-workspace guard, audit and RLS for every new table.
do $$
declare t text;
begin
  foreach t in array array['coachpilot_historical_lifts','coachpilot_body_metrics','coachpilot_progress_photos','coachpilot_weekly_checkins',
    'coachpilot_messages','coachpilot_nutrition_targets','coachpilot_nutrition_logs'] loop
    execute format('create trigger cp_check_ws before insert or update on public.%I for each row execute function public.cp_check_client_ws()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('create policy "coach manages" on public.%I for all to authenticated using (cp_private.cp_is_coach(workspace_id)) with check (cp_private.cp_is_coach(workspace_id))', t);
  end loop;
end $$;
create trigger cp_audit after insert or update or delete on public.coachpilot_historical_lifts for each row execute function public.cp_audit();
create trigger cp_audit after insert or update or delete on public.coachpilot_progress_photos for each row execute function public.cp_audit();

-- Client permissions
create policy "client reads own lifts" on public.coachpilot_historical_lifts for select to authenticated using (cp_private.cp_is_client(client_id));
create policy "client manages own metrics" on public.coachpilot_body_metrics for all to authenticated using (cp_private.cp_is_client(client_id)) with check (cp_private.cp_is_client(client_id));
create policy "client manages own photos" on public.coachpilot_progress_photos for all to authenticated using (cp_private.cp_is_client(client_id)) with check (cp_private.cp_is_client(client_id));
create policy "client reads own targets" on public.coachpilot_nutrition_targets for select to authenticated using (cp_private.cp_is_client(client_id));
create policy "client manages own food log" on public.coachpilot_nutrition_logs for all to authenticated using (cp_private.cp_is_client(client_id)) with check (cp_private.cp_is_client(client_id));
create policy "client reads own messages" on public.coachpilot_messages for select to authenticated using (cp_private.cp_is_client(client_id));
create policy "client sends own messages" on public.coachpilot_messages for insert to authenticated
  with check (cp_private.cp_is_client(client_id) and sender_id = (select auth.uid()) and from_coach = false);
create policy "client reads own check-ins" on public.coachpilot_weekly_checkins for select to authenticated using (cp_private.cp_is_client(client_id));
create policy "client submits own check-in" on public.coachpilot_weekly_checkins for insert to authenticated with check (cp_private.cp_is_client(client_id) and coach_feedback is null and reviewed_at is null);
-- Clients may edit their answers until the coach reviews; they can never write coach feedback.
create policy "client edits unreviewed check-in" on public.coachpilot_weekly_checkins for update to authenticated
  using (cp_private.cp_is_client(client_id) and reviewed_at is null) with check (cp_private.cp_is_client(client_id) and coach_feedback is null and reviewed_at is null);
-- Coach messages must come from the coach themself.
create or replace function public.cp_message_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.from_coach and not cp_private.cp_is_coach(new.workspace_id) then raise exception 'Only coaches can send coach messages'; end if;
  if not new.from_coach and not cp_private.cp_is_client(new.client_id) then raise exception 'Only the client can send client messages'; end if;
  if tg_op = 'INSERT' then new.sender_id := (select auth.uid()); end if;
  return new;
end $$;
revoke execute on function public.cp_message_guard from public, anon, authenticated;
drop policy "coach manages" on public.coachpilot_messages;
create policy "coach reads messages" on public.coachpilot_messages for select to authenticated using (cp_private.cp_is_coach(workspace_id));
create policy "coach sends messages" on public.coachpilot_messages for insert to authenticated with check (cp_private.cp_is_coach(workspace_id) and from_coach = true);
create trigger cp_message_guard before insert on public.coachpilot_messages for each row execute function public.cp_message_guard();

-- Mark messages read (either side) without opening wider update rights.
create or replace function public.cp_mark_read(cid uuid) returns void language plpgsql security definer set search_path = '' as $$
declare ws uuid;
begin
  select workspace_id into ws from public.coachpilot_clients where id = cid;
  if cp_private.cp_is_coach(ws) then
    update public.coachpilot_messages set read_at = now() where client_id = cid and from_coach = false and read_at is null;
  elsif cp_private.cp_is_client(cid) then
    update public.coachpilot_messages set read_at = now() where client_id = cid and from_coach = true and read_at is null;
  else raise exception 'Not allowed'; end if;
end $$;

-- Online clients start and finish a program workout without a booked session (never uses credits).
create or replace function public.cp_client_start_workout(p_block int, p_day text, p_date date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c record; sid uuid; b record;
begin
  select * into c from public.coachpilot_clients where user_id = (select auth.uid()) and access_status = 'active' and status = 'active' limit 1;
  if c.id is null then raise exception 'No active client account'; end if;
  select * into b from public.coachpilot_programs where client_id = c.id and block_number = p_block and status = 'approved';
  if b.id is null then raise exception 'Program not found'; end if;
  if p_date < (now() at time zone 'Asia/Manila')::date - 7 or p_date > (now() at time zone 'Asia/Manila')::date + 1 then raise exception 'Choose a date within the last week'; end if;
  select id into sid from public.coachpilot_sessions where client_id = c.id and session_date = p_date and day_label = left(p_day, 20) and block_number = p_block and service = 'Online Coaching' limit 1;
  if sid is not null then return sid; end if;
  insert into public.coachpilot_sessions(workspace_id, client_id, service, session_date, session_time, status, block_number, week, day_label, notes)
  values (c.workspace_id, c.id, 'Online Coaching', p_date, (now() at time zone 'Asia/Manila')::time, 'booked', p_block,
          greatest(1, 1 + ((p_date - b.start_date) / 7)), left(p_day, 20), 'Started by client')
  returning id into sid;
  return sid;
end $$;
create or replace function public.cp_client_finish_workout(sid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.coachpilot_sessions s set status = 'done', client_confirmed_at = now()
  where s.id = sid and s.service = 'Online Coaching' and cp_private.cp_is_client(s.client_id) and s.status = 'booked';
  if not found then
    update public.coachpilot_sessions s set client_confirmed_at = now() where s.id = sid and cp_private.cp_is_client(s.client_id);
  end if;
end $$;
revoke execute on function public.cp_mark_read, public.cp_client_start_workout, public.cp_client_finish_workout from public, anon;
grant execute on function public.cp_mark_read, public.cp_client_start_workout, public.cp_client_finish_workout to authenticated;

-- Private bucket for progress photos: <workspace_id>/<client_id>/<file>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('coachpilot-photos', 'coachpilot-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
create policy "coachpilot photos read" on storage.objects for select to authenticated using (
  bucket_id = 'coachpilot-photos' and (
    cp_private.cp_is_coach(((storage.foldername(name))[1])::uuid) or cp_private.cp_is_client(((storage.foldername(name))[2])::uuid)));
create policy "coachpilot photos upload" on storage.objects for insert to authenticated with check (
  bucket_id = 'coachpilot-photos' and (
    cp_private.cp_is_coach(((storage.foldername(name))[1])::uuid)
    or (cp_private.cp_is_client(((storage.foldername(name))[2])::uuid)
        and exists (select 1 from public.coachpilot_clients c where c.id = ((storage.foldername(name))[2])::uuid and c.workspace_id = ((storage.foldername(name))[1])::uuid))));
create policy "coachpilot photos delete" on storage.objects for delete to authenticated using (
  bucket_id = 'coachpilot-photos' and (
    cp_private.cp_is_coach(((storage.foldername(name))[1])::uuid) or cp_private.cp_is_client(((storage.foldername(name))[2])::uuid)));
