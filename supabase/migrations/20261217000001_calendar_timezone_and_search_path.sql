-- 1. Harden calendar trigger (search_path + timezone tolerance)
create or replace function public.enforce_today_calendar_log()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if abs(new.log_date - current_date) > 1 and not public.is_admin() then
    raise exception 'Only today''s date can be logged to keep streaks & contests fair.';
  end if;
  return new;
end;
$$;

-- 2. Revoke unnecessary direct RPC execution on SECURITY DEFINER trigger functions
revoke execute on function public.handle_new_user_profile() from public, anon, authenticated;
revoke execute on function public.prevent_role_escalation() from public, anon, authenticated;
revoke execute on function public.set_admin_audit_metadata() from public, anon, authenticated;
revoke execute on function public.validate_contest_entry() from public, anon, authenticated;

-- 3. Add covering index for contest_entries user_id FK
create index if not exists contest_entries_user_id_idx on public.contest_entries (user_id);

-- 4. Optimize RLS policies with (select auth.uid()) and eliminate overlapping permissive SELECT/INSERT policies
drop policy if exists "Users view own profile" on public.profiles;
create policy "Users view own profile" on public.profiles
  for select to authenticated using ((select auth.uid()) = id or public.is_admin());

drop policy if exists "Users insert own profile" on public.profiles;
create policy "Users insert own profile" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id and role = 'user');

drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

drop policy if exists "Users manage own preferences" on public.user_preferences;
create policy "Users manage own preferences" on public.user_preferences
  for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "Users manage own calendar" on public.calendar_logs;
create policy "Users manage own calendar" on public.calendar_logs
  for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "Users manage own meals" on public.meal_logs;
create policy "Users manage own meals" on public.meal_logs
  for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "Users manage own body check-ins" on public.body_checkins;
create policy "Users manage own body check-ins" on public.body_checkins
  for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "Admin write config" on public.app_config;
create policy "Admin insert config" on public.app_config for insert to authenticated with check (public.is_admin());
create policy "Admin update config" on public.app_config for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete config" on public.app_config for delete to authenticated using (public.is_admin());

drop policy if exists "Admin write global foods" on public.global_foods;
create policy "Admin insert global foods" on public.global_foods for insert to authenticated with check (public.is_admin());
create policy "Admin update global foods" on public.global_foods for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete global foods" on public.global_foods for delete to authenticated using (public.is_admin());

drop policy if exists "Admin write contests" on public.contests;
create policy "Admin insert contests" on public.contests for insert to authenticated with check (public.is_admin());
create policy "Admin update contests" on public.contests for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete contests" on public.contests for delete to authenticated using (public.is_admin());

drop policy if exists "Admin write hall of fame" on public.hall_of_fame;
create policy "Admin insert hall of fame" on public.hall_of_fame for insert to authenticated with check (public.is_admin());
create policy "Admin update hall of fame" on public.hall_of_fame for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete hall of fame" on public.hall_of_fame for delete to authenticated using (public.is_admin());

drop policy if exists "Admin manage workout templates" on public.workout_templates;
create policy "Admin insert workout templates" on public.workout_templates for insert to authenticated with check (public.is_admin());
create policy "Admin update workout templates" on public.workout_templates for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete workout templates" on public.workout_templates for delete to authenticated using (public.is_admin());

drop policy if exists "Users insert own contest entry" on public.contest_entries;
drop policy if exists "Users view own entries or admin" on public.contest_entries;
drop policy if exists "Admin manage contest entries" on public.contest_entries;
create policy "Users view own entries or admin" on public.contest_entries
  for select to authenticated using ((select auth.uid()) = user_id or public.is_admin());
create policy "Users or admin insert contest entries" on public.contest_entries
  for insert to authenticated with check ((select auth.uid()) = user_id or public.is_admin());
create policy "Admin update contest entries" on public.contest_entries
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete contest entries" on public.contest_entries
  for delete to authenticated using (public.is_admin());
