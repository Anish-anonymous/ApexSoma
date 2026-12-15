-- 1. Durable per-user hourly quota for scan-meal Edge Function
create table if not exists public.meal_scan_usage (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null default now(),
  scan_count int not null default 0 check (scan_count >= 0)
);

alter table public.meal_scan_usage enable row level security;

drop policy if exists "Users view own scan usage" on public.meal_scan_usage;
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

-- 2. Lightweight anonymous/authenticated usage telemetry for mobile acceptance insights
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

drop policy if exists "Anyone insert own or anonymous analytics" on public.analytics_events;
create policy "Anyone insert own or anonymous analytics" on public.analytics_events
  for insert to anon, authenticated
  with check (user_id is null or user_id = (select auth.uid()));

drop policy if exists "Admin read analytics events" on public.analytics_events;
create policy "Admin read analytics events" on public.analytics_events
  for select to authenticated
  using (public.is_admin());
