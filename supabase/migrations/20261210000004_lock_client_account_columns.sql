-- Only the server (Edge Function / security-definer RPCs) may link a login account to a client.
revoke insert, update on public.coachpilot_clients from authenticated;
grant insert (id, workspace_id, name, email, goal, level, phase, days_per_week, session_minutes, training_age_months, equipment, start_date, status)
  on public.coachpilot_clients to authenticated;
grant update (name, email, goal, level, phase, days_per_week, session_minutes, training_age_months, equipment, start_date, status)
  on public.coachpilot_clients to authenticated;

-- Changing a client's email unlinks the old login so it can't be reused for a different person.
create or replace function public.cp_client_email_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email is distinct from old.email and old.user_id is not null then
    new.user_id := null;
    new.access_status := 'not_invited';
  end if;
  return new;
end $$;
revoke execute on function public.cp_client_email_change from public, anon, authenticated;
create trigger cp_client_email_change before update of email on public.coachpilot_clients
  for each row execute function public.cp_client_email_change();
