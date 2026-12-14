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
as $$
begin
  if new.log_date <> current_date and not public.is_admin() then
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
  ('announcement', '{"enabled":false,"text":""}'::jsonb)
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
  created_at timestamptz not null default now()
);

-- 7. Contests, Entries & Founding Hall of Fame
create table if not exists public.contests (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  reward text not null,
  description text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.contest_entries (
  id uuid primary key default gen_random_uuid(),
  contest_id uuid not null references public.contests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null,
  detail text not null,
  created_at timestamptz not null default now(),
  unique (contest_id, user_id)
);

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
    where id = new.contest_id and active = true
  ) then
    raise exception 'This contest is not accepting entries.';
  end if;

  select username into new.username
  from public.profiles
  where id = auth.uid();
  if new.username is null then
    raise exception 'A verified profile is required to enter a contest.';
  end if;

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
  created_at timestamptz not null default now()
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

-- Profiles policies
create policy "Users view own profile" on public.profiles for select using (auth.uid() = id or public.is_admin());
create policy "Users insert own profile" on public.profiles for insert with check (auth.uid() = id and role = 'user');
create policy "Users update own profile" on public.profiles for update using (auth.uid() = id);

-- Account settings and workout selections.
create policy "Users manage own preferences" on public.user_preferences for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Calendar & Meals policies
create policy "Users manage own calendar" on public.calendar_logs for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users manage own meals" on public.meal_logs for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users manage own body check-ins" on public.body_checkins for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Public read / Admin write policies
create policy "Public read config" on public.app_config for select using (true);
create policy "Admin write config" on public.app_config for all using (public.is_admin()) with check (public.is_admin());

create policy "Public read global foods" on public.global_foods for select using (true);
create policy "Admin write global foods" on public.global_foods for all using (public.is_admin()) with check (public.is_admin());

create policy "Public read contests" on public.contests for select using (true);
create policy "Admin write contests" on public.contests for all using (public.is_admin()) with check (public.is_admin());

create policy "Users insert own contest entry" on public.contest_entries for insert with check (auth.uid() = user_id);
create policy "Users view own entries or admin" on public.contest_entries for select using (auth.uid() = user_id or public.is_admin());

create policy "Public read hall of fame" on public.hall_of_fame for select using (true);
create policy "Admin write hall of fame" on public.hall_of_fame for all using (public.is_admin()) with check (public.is_admin());

-- NOTE: Promote your own account to admin ONCE via Supabase SQL Editor (never in frontend code):
-- update public.profiles set role = 'admin' where username = 'apex_founder';
