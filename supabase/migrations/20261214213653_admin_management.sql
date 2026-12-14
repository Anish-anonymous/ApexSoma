alter table public.contests
  add column if not exists starts_at timestamptz,
  add column if not exists ends_at timestamptz,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists updated_by uuid references auth.users(id) on delete set null;

alter table public.contest_entries
  add column if not exists status text not null default 'pending',
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists updated_by uuid references auth.users(id) on delete set null;

alter table public.hall_of_fame
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists updated_by uuid references auth.users(id) on delete set null;

alter table public.global_foods
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists updated_by uuid references auth.users(id) on delete set null;

update public.contests set updated_at = created_at where updated_by is null;
update public.contest_entries set updated_at = created_at where updated_by is null;
update public.hall_of_fame set updated_at = created_at where updated_by is null;
update public.global_foods set updated_at = created_at where updated_by is null;

insert into public.app_config (key, value)
values ('admin_management_schema', '{"version":1}'::jsonb)
on conflict (key) do update set value = excluded.value;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'contests_schedule_order'
      and conrelid = 'public.contests'::regclass
  ) then
    alter table public.contests
      add constraint contests_schedule_order
      check (starts_at is null or ends_at is null or starts_at < ends_at);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'contest_entries_status_allowed'
      and conrelid = 'public.contest_entries'::regclass
  ) then
    alter table public.contest_entries
      add constraint contest_entries_status_allowed
      check (status in ('pending', 'verified', 'winner', 'flagged'));
  end if;
end;
$$;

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

create index if not exists contest_entries_filter_idx
  on public.contest_entries (contest_id, status, created_at desc);

alter table public.workout_templates enable row level security;

drop policy if exists "Public read workout templates" on public.workout_templates;
create policy "Public read workout templates"
  on public.workout_templates for select using (active = true or public.is_admin());

drop policy if exists "Admin manage workout templates" on public.workout_templates;
create policy "Admin manage workout templates"
  on public.workout_templates for all using (public.is_admin()) with check (public.is_admin());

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

drop trigger if exists trg_contests_audit_metadata on public.contests;
create trigger trg_contests_audit_metadata
before insert or update on public.contests
for each row execute function public.set_admin_audit_metadata();

drop trigger if exists trg_contest_entries_audit_metadata on public.contest_entries;
create trigger trg_contest_entries_audit_metadata
before insert or update on public.contest_entries
for each row execute function public.set_admin_audit_metadata();

drop trigger if exists trg_hall_of_fame_audit_metadata on public.hall_of_fame;
create trigger trg_hall_of_fame_audit_metadata
before insert or update on public.hall_of_fame
for each row execute function public.set_admin_audit_metadata();

drop trigger if exists trg_global_foods_audit_metadata on public.global_foods;
create trigger trg_global_foods_audit_metadata
before insert or update on public.global_foods
for each row execute function public.set_admin_audit_metadata();

drop trigger if exists trg_workout_templates_audit_metadata on public.workout_templates;
create trigger trg_workout_templates_audit_metadata
before insert or update on public.workout_templates
for each row execute function public.set_admin_audit_metadata();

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

drop policy if exists "Admin manage contest entries" on public.contest_entries;
create policy "Admin manage contest entries"
  on public.contest_entries for all using (public.is_admin()) with check (public.is_admin());
