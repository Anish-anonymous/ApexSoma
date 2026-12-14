create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  workout_goal text not null default 'recomp' check (workout_goal in ('recomp', 'hypertrophy', 'strength', 'athletic', 'isometric')),
  workout_env text not null default 'gym' check (workout_env in ('gym', 'home')),
  active_workout_day int not null default 0 check (active_workout_day between 0 and 30),
  day_type text not null default 'training' check (day_type in ('training', 'rest')),
  eating_mode text not null default 'standard' check (eating_mode in ('standard', 'lowappetite', 'recovery')),
  notifications jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_preferences enable row level security;
drop policy if exists "Users manage own preferences" on public.user_preferences;
create policy "Users manage own preferences" on public.user_preferences
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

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
