-- ============================================================
-- ApexSoma Production PostgreSQL Schema (Supabase + RLS)
-- Run in Supabase SQL Editor. Zero frontend admin trust.
-- ============================================================

create extension if not exists "pgcrypto";

-- 1. User Profiles (role is server-managed; users cannot self-promote to admin)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null default 'Athlete',
  sex text not null default 'male' check (sex in ('male', 'female')),
  age int not null default 25 check (age between 16 and 100),
  weight_kg numeric(5,2) not null default 80 check (weight_kg between 30 and 300),
  height_cm numeric(5,1) not null default 175 check (height_cm between 100 and 250),
  target_weight_kg numeric(5,2) not null default 72 check (target_weight_kg between 30 and 250),
  body_type text not null default 'endomorph' check (body_type in ('endomorph', 'mesomorph', 'ectomorph')),
  diet text not null default 'all' check (diet in ('all', 'veg', 'egg', 'nonveg')),
  training_pref text not null default 'hybrid' check (training_pref in ('hybrid', 'home_only')),
  unit_system text not null default 'metric' check (unit_system in ('metric', 'imperial')),
  language text not null default 'en' check (language in ('en', 'hi', 'es', 'fr', 'de', 'ar')),
  role text not null default 'user' check (role in ('user', 'admin')),
  quiet_hours jsonb not null default '{"enabled":true,"officeDnd":true,"officeStart":"09:00","officeEnd":"18:00","sleepDnd":true,"sleepStart":"22:00","sleepEnd":"07:00"}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Create a server-owned profile for every new authenticated account.
create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  base_username text;
begin
  base_username := regexp_replace(lower(split_part(coalesce(new.email, ''), '@', 1)), '[^a-z0-9_]', '_', 'g');
  base_username := trim(both '_' from base_username);
  if length(base_username) < 3 then
    base_username := 'athlete';
  end if;

  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    left(base_username, 11) || '_' || left(replace(new.id::text, '-', ''), 8),
    left(coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), nullif(new.raw_user_meta_data->>'name', ''), 'Athlete'), 80)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_create_profile_for_new_user on auth.users;
create trigger trg_create_profile_for_new_user
after insert on auth.users
for each row execute function public.handle_new_user_profile();

-- Helper: Server-side admin check (SECURITY DEFINER avoids recursive RLS)
create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- Trigger: Prevent non-admins from escalating their own role column
create or replace function public.prevent_role_escalation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role is distinct from old.role and not public.is_admin() then
    raise exception 'Permission denied: cannot modify role';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_prevent_role_escalation on public.profiles;
create trigger trg_prevent_role_escalation
before update on public.profiles
for each row execute function public.prevent_role_escalation();

-- Private account preferences for workout selections and notification settings.
create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  workout_goal text not null default 'recomp' check (workout_goal in ('recomp', 'hypertrophy', 'strength', 'athletic', 'isometric')),
  workout_env text not null default 'gym' check (workout_env in ('gym', 'home')),
  active_workout_day int not null default 0 check (active_workout_day between 0 and 30),
  day_type text not null default 'training' check (day_type in ('training', 'rest')),
  eating_mode text not null default 'standard' check (eating_mode in ('standard', 'lowappetite', 'recovery')),
  notifications jsonb not null default '{}'::jsonb,
  daily_habits jsonb not null default '{"water":false,"steps":false,"proteinFirst":false,"sleep":false}'::jsonb,
  habits_date date,
  workout_progress jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 2. Calendar Logs (Anti-cheat: server enforces log_date = current_date on insert/update)
create table if not exists public.calendar_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null default current_date,
  status text not null check (status in ('gym', 'home', 'rest')),
  created_at timestamptz not null default now(),
  unique (user_id, log_date)
);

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

drop trigger if exists trg_enforce_today_calendar on public.calendar_logs;
create trigger trg_enforce_today_calendar
before insert or update on public.calendar_logs
for each row execute function public.enforce_today_calendar_log();

-- 3. Meal Logs
create table if not exists public.meal_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null default current_date,
  name text not null,
  kcal int not null check (kcal between 0 and 6000),
  protein_g int not null default 0 check (protein_g between 0 and 400),
  carbs_g int not null default 0 check (carbs_g between 0 and 600),
  fat_g int not null default 0 check (fat_g between 0 and 300),
  created_at timestamptz not null default now()
);

create index if not exists meal_logs_user_date_idx on public.meal_logs (user_id, log_date desc);

-- 4. Body Check-ins
create table if not exists public.body_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  log_date date not null default current_date,
  weight_kg numeric(5,2) not null check (weight_kg between 30 and 300),
  waist_cm numeric(5,1) check (waist_cm between 45 and 200),
  created_at timestamptz not null default now(),
  unique (user_id, log_date)
);

create index if not exists body_checkins_user_date_idx on public.body_checkins (user_id, log_date desc);

-- 5. Global App Config (Feature Flags & Announcements — Admin write only)
create table if not exists public.app_config (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.app_config (key, value) values
  ('feature_flags', '{"aiCamera":true,"photoMeals":true,"maintenance":false}'::jsonb),
  ('announcement', '{"enabled":false,"text":""}'::jsonb),
  ('admin_management_schema', '{"version":1}'::jsonb)
on conflict (key) do nothing;

-- 6. Global Food Catalog (Public read, Admin write)
create table if not exists public.global_foods (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  cuisine text not null,
  kcal int not null check (kcal between 0 and 6000),
  protein_g int not null check (protein_g between 0 and 400),
  carbs_g int not null check (carbs_g between 0 and 600),
  fat_g int not null check (fat_g between 0 and 300),
  credited_username text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

-- 7. Contests, Entries & Founding Hall of Fame
create table if not exists public.contests (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  reward text not null,
  description text not null,
  active boolean not null default true,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  check (starts_at is null or ends_at is null or starts_at < ends_at)
);

create table if not exists public.contest_entries (
  id uuid primary key default gen_random_uuid(),
  contest_id uuid not null references public.contests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null,
  detail text not null,
  status text not null default 'pending' check (status in ('pending', 'verified', 'winner', 'flagged')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  unique (contest_id, user_id)
);

create index if not exists contest_entries_filter_idx
  on public.contest_entries (contest_id, status, created_at desc);

create index if not exists contest_entries_user_id_idx
  on public.contest_entries (user_id);

create or replace function public.validate_contest_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id is distinct from auth.uid() then
    raise exception 'Contest entries can only be submitted for the signed-in user.';
  end if;

  if not exists (
    select 1 from public.contests
    where id = new.contest_id
      and active = true
      and (starts_at is null or starts_at <= now())
      and (ends_at is null or ends_at > now())
  ) then
    raise exception 'This contest is not accepting entries.';
  end if;

  select username into new.username
  from public.profiles
  where id = auth.uid();
  if new.username is null then
    raise exception 'A verified profile is required to enter a contest.';
  end if;

  new.status := 'pending';
  return new;
end;
$$;

drop trigger if exists trg_validate_contest_entry on public.contest_entries;
create trigger trg_validate_contest_entry
before insert on public.contest_entries
for each row execute function public.validate_contest_entry();

create table if not exists public.hall_of_fame (
  id uuid primary key default gen_random_uuid(),
  display_name text not null,
  username text not null,
  category text not null,
  credit text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create table if not exists public.workout_templates (
  id uuid primary key default gen_random_uuid(),
  goal text not null check (goal in ('recomp', 'hypertrophy', 'strength', 'athletic', 'isometric')),
  day_index int not null check (day_index between 0 and 3),
  title text not null check (length(title) between 1 and 100),
  focus text not null default '',
  gym_exercises jsonb not null default '[]'::jsonb check (jsonb_typeof(gym_exercises) = 'array'),
  home_exercises jsonb not null default '[]'::jsonb check (jsonb_typeof(home_exercises) = 'array'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  unique (goal, day_index)
);

-- 8. Enable Row-Level Security (RLS) Everywhere
alter table public.profiles enable row level security;
alter table public.user_preferences enable row level security;
alter table public.calendar_logs enable row level security;
alter table public.meal_logs enable row level security;
alter table public.body_checkins enable row level security;
alter table public.app_config enable row level security;
alter table public.global_foods enable row level security;
alter table public.contests enable row level security;
alter table public.contest_entries enable row level security;
alter table public.hall_of_fame enable row level security;
alter table public.workout_templates enable row level security;

-- Profiles policies
create policy "Users view own profile" on public.profiles for select to authenticated using ((select auth.uid()) = id or public.is_admin());
create policy "Users insert own profile" on public.profiles for insert to authenticated with check ((select auth.uid()) = id and role = 'user');
create policy "Users update own profile" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- Account settings and workout selections.
create policy "Users manage own preferences" on public.user_preferences for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Calendar & Meals policies
create policy "Users manage own calendar" on public.calendar_logs for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users manage own meals" on public.meal_logs for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users manage own body check-ins" on public.body_checkins for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Public read / Admin write policies
create policy "Public read config" on public.app_config for select using (true);
create policy "Admin insert config" on public.app_config for insert to authenticated with check (public.is_admin());
create policy "Admin update config" on public.app_config for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete config" on public.app_config for delete to authenticated using (public.is_admin());

create policy "Public read global foods" on public.global_foods for select using (true);
create policy "Admin insert global foods" on public.global_foods for insert to authenticated with check (public.is_admin());
create policy "Admin update global foods" on public.global_foods for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete global foods" on public.global_foods for delete to authenticated using (public.is_admin());

create policy "Public read contests" on public.contests for select using (true);
create policy "Admin insert contests" on public.contests for insert to authenticated with check (public.is_admin());
create policy "Admin update contests" on public.contests for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete contests" on public.contests for delete to authenticated using (public.is_admin());

create policy "Users view own entries or admin" on public.contest_entries for select to authenticated using ((select auth.uid()) = user_id or public.is_admin());
create policy "Users or admin insert contest entries" on public.contest_entries for insert to authenticated with check ((select auth.uid()) = user_id or public.is_admin());
create policy "Admin update contest entries" on public.contest_entries for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete contest entries" on public.contest_entries for delete to authenticated using (public.is_admin());

create policy "Public read hall of fame" on public.hall_of_fame for select using (true);
create policy "Admin insert hall of fame" on public.hall_of_fame for insert to authenticated with check (public.is_admin());
create policy "Admin update hall of fame" on public.hall_of_fame for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete hall of fame" on public.hall_of_fame for delete to authenticated using (public.is_admin());

create policy "Public read workout templates" on public.workout_templates for select using (active = true or public.is_admin());
create policy "Admin insert workout templates" on public.workout_templates for insert to authenticated with check (public.is_admin());
create policy "Admin update workout templates" on public.workout_templates for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admin delete workout templates" on public.workout_templates for delete to authenticated using (public.is_admin());

create or replace function public.set_admin_audit_metadata()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

create trigger trg_contests_audit_metadata
before insert or update on public.contests
for each row execute function public.set_admin_audit_metadata();

create trigger trg_contest_entries_audit_metadata
before insert or update on public.contest_entries
for each row execute function public.set_admin_audit_metadata();

create trigger trg_hall_of_fame_audit_metadata
before insert or update on public.hall_of_fame
for each row execute function public.set_admin_audit_metadata();

create trigger trg_global_foods_audit_metadata
before insert or update on public.global_foods
for each row execute function public.set_admin_audit_metadata();

create trigger trg_workout_templates_audit_metadata
before insert or update on public.workout_templates
for each row execute function public.set_admin_audit_metadata();

revoke execute on function public.handle_new_user_profile() from public, anon, authenticated;
revoke execute on function public.prevent_role_escalation() from public, anon, authenticated;
revoke execute on function public.set_admin_audit_metadata() from public, anon, authenticated;
revoke execute on function public.validate_contest_entry() from public, anon, authenticated;

-- 9. Durable scan-meal quota & anonymous usage telemetry
create table if not exists public.meal_scan_usage (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null default now(),
  scan_count int not null default 0 check (scan_count >= 0)
);

alter table public.meal_scan_usage enable row level security;
create policy "Users view own scan usage" on public.meal_scan_usage
  for select to authenticated using ((select auth.uid()) = user_id);

create or replace function public.check_and_increment_scan_quota(p_max_per_hour int default 15)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v_window timestamptz;
  v_count int;
begin
  if uid is null then
    return false;
  end if;

  insert into public.meal_scan_usage (user_id, window_start, scan_count)
  values (uid, now(), 0)
  on conflict (user_id) do nothing;

  select window_start, scan_count into v_window, v_count
  from public.meal_scan_usage
  where user_id = uid
  for update;

  if v_window <= now() - interval '1 hour' then
    update public.meal_scan_usage
    set window_start = now(), scan_count = 1
    where user_id = uid;
    return true;
  end if;

  if v_count < p_max_per_hour then
    update public.meal_scan_usage
    set scan_count = scan_count + 1
    where user_id = uid;
    return true;
  end if;

  return false;
end;
$$;

revoke execute on function public.check_and_increment_scan_quota(int) from public, anon;
grant execute on function public.check_and_increment_scan_quota(int) to authenticated;

create table if not exists public.analytics_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  event_name text not null check (length(event_name) between 1 and 60),
  props jsonb not null default '{}'::jsonb check (jsonb_typeof(props) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists analytics_events_name_created_idx
  on public.analytics_events (event_name, created_at desc);

create index if not exists analytics_events_user_id_idx
  on public.analytics_events (user_id);

alter table public.analytics_events enable row level security;

create policy "Anyone insert own or anonymous analytics" on public.analytics_events
  for insert to anon, authenticated
  with check (user_id is null or user_id = (select auth.uid()));

create policy "Admin read analytics events" on public.analytics_events
  for select to authenticated
  using (public.is_admin());

-- NOTE: Promote your own account to admin ONCE via Supabase SQL Editor (never in frontend code):
-- update public.profiles set role = 'admin' where username = 'apex_founder';
