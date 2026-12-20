-- Migration: Server-verified 7-day email trials, Pro entitlements, multi-category contests,
-- winner portrait uploads (contest-media), Hall of Fame badges/photos, promo codes & admin grants.

-- 1. Profile entitlement & badge columns
alter table public.profiles
  add column if not exists trial_started_at timestamptz,
  add column if not exists trial_ends_at timestamptz,
  add column if not exists pro_until timestamptz,
  add column if not exists badges text[] not null default '{}';

-- 2. Canonical normalized email trial ledger (prevents delete & re-signup resets)
create table if not exists public.email_trials (
  canonical_email text primary key,
  trial_started_at timestamptz not null default now(),
  trial_ends_at timestamptz not null default (now() + interval '7 days'),
  first_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.email_trials enable row level security;
-- No client SELECT/INSERT/UPDATE/DELETE policies on email_trials; accessed solely by SECURITY DEFINER triggers/functions.

create or replace function public.canonical_trial_email(p_email text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_raw text := lower(trim(coalesce(p_email, '')));
  v_at int;
  v_local text;
  v_domain text;
  v_plus int;
begin
  v_at := length(v_raw) - position('@' in reverse(v_raw)) + 1;
  if position('@' in v_raw) = 0 or v_at <= 1 then
    return v_raw;
  end if;
  v_local := left(v_raw, v_at - 1);
  v_domain := substr(v_raw, v_at + 1);
  v_plus := position('+' in v_local);
  if v_plus > 0 then
    v_local := left(v_local, v_plus - 1);
  end if;
  if v_domain in ('gmail.com', 'googlemail.com') then
    v_local := replace(v_local, '.', '');
  end if;
  return v_local || '@' || v_domain;
end;
$$;

-- Backfill existing profiles without a trial window
do $$
declare
  rec record;
  v_canon text;
  v_start timestamptz := now();
  v_end timestamptz := now() + interval '7 days';
begin
  perform set_config('app.bypass_profile_guard', 'on', true);
  for rec in
    select p.id, u.email
    from public.profiles p
    left join auth.users u on u.id = p.id
    where p.trial_ends_at is null
  loop
    v_canon := public.canonical_trial_email(rec.email);
    if v_canon <> '' then
      insert into public.email_trials (canonical_email, trial_started_at, trial_ends_at, first_user_id)
      values (v_canon, v_start, v_end, rec.id)
      on conflict (canonical_email) do nothing;

      select trial_started_at, trial_ends_at into v_start, v_end
      from public.email_trials where canonical_email = v_canon;
    end if;
    update public.profiles
    set trial_started_at = coalesce(trial_started_at, v_start),
        trial_ends_at = coalesce(trial_ends_at, v_end)
    where id = rec.id;
  end loop;
end $$;

-- Protect privileged profile fields (including role escalation and entitlement tampering)
create or replace function public.guard_profile_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('app.bypass_profile_guard', true) = 'on'
     or auth.uid() is null
     or public.is_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.role := 'user';
    new.pro_until := null;
    new.badges := '{}'::text[];
    return new;
  end if;

  if new.role is distinct from old.role
     or new.trial_started_at is distinct from old.trial_started_at
     or new.trial_ends_at is distinct from old.trial_ends_at
     or new.pro_until is distinct from old.pro_until
     or new.badges is distinct from old.badges then
    raise exception 'Privileged account fields cannot be modified directly.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_profile_privileged_columns on public.profiles;
create trigger trg_guard_profile_privileged_columns
before insert or update on public.profiles
for each row execute function public.guard_profile_privileged_columns();

-- Update signup trigger to assign one-time canonical 7-day email trial
create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  base_username text;
  v_canon text;
  v_trial_start timestamptz := now();
  v_trial_end timestamptz := now() + interval '7 days';
begin
  perform set_config('app.bypass_profile_guard', 'on', true);
  base_username := regexp_replace(lower(split_part(coalesce(new.email, ''), '@', 1)), '[^a-z0-9_]', '_', 'g');
  base_username := trim(both '_' from base_username);
  if length(base_username) < 3 then
    base_username := 'athlete';
  end if;

  v_canon := public.canonical_trial_email(new.email);
  if v_canon <> '' then
    insert into public.email_trials (canonical_email, trial_started_at, trial_ends_at, first_user_id)
    values (v_canon, v_trial_start, v_trial_end, new.id)
    on conflict (canonical_email) do nothing;

    select trial_started_at, trial_ends_at
    into v_trial_start, v_trial_end
    from public.email_trials
    where canonical_email = v_canon;
  end if;

  insert into public.profiles (id, username, display_name, trial_started_at, trial_ends_at)
  values (
    new.id,
    left(base_username, 11) || '_' || left(replace(new.id::text, '-', ''), 8),
    left(coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), nullif(new.raw_user_meta_data->>'name', ''), 'Athlete'), 80),
    v_trial_start,
    v_trial_end
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

-- 3. Active plan helper & RLS enforcement on fitness writes (reads remain open for history/export)
create or replace function public.has_active_plan(p_uid uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = case when public.is_admin() then coalesce(p_uid, auth.uid()) else auth.uid() end
      and (
        p.role = 'admin'
        or (p.pro_until is not null and p.pro_until > now())
        or (p.trial_ends_at is not null and p.trial_ends_at > now())
      )
  );
$$;

revoke execute on function public.has_active_plan(uuid) from public, anon;
grant execute on function public.has_active_plan(uuid) to authenticated;

drop policy if exists "Users manage own meals" on public.meal_logs;
create policy "Users view own meals" on public.meal_logs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users insert own meals on active plan" on public.meal_logs
  for insert to authenticated with check ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));
create policy "Users update own meals on active plan" on public.meal_logs
  for update to authenticated
  using ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())))
  with check ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));
create policy "Users delete own meals on active plan" on public.meal_logs
  for delete to authenticated using ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));

drop policy if exists "Users manage own calendar" on public.calendar_logs;
create policy "Users view own calendar" on public.calendar_logs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users insert own calendar on active plan" on public.calendar_logs
  for insert to authenticated with check ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));
create policy "Users update own calendar on active plan" on public.calendar_logs
  for update to authenticated
  using ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())))
  with check ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));
create policy "Users delete own calendar on active plan" on public.calendar_logs
  for delete to authenticated using ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));

drop policy if exists "Users manage own body check-ins" on public.body_checkins;
create policy "Users view own body check-ins" on public.body_checkins
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users insert own body check-ins on active plan" on public.body_checkins
  for insert to authenticated with check ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));
create policy "Users update own body check-ins on active plan" on public.body_checkins
  for update to authenticated
  using ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())))
  with check ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));
create policy "Users delete own body check-ins on active plan" on public.body_checkins
  for delete to authenticated using ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));

drop policy if exists "Users manage own preferences" on public.user_preferences;
create policy "Users view own preferences" on public.user_preferences
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users insert own preferences on active plan" on public.user_preferences
  for insert to authenticated with check ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));
create policy "Users update own preferences on active plan" on public.user_preferences
  for update to authenticated
  using ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())))
  with check ((select auth.uid()) = user_id and public.has_active_plan((select auth.uid())));

-- 4. Multi-category contests, attachments & Hall of Fame winner photos/badges
alter table public.contests
  add column if not exists category text not null default 'community';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'contests_category_allowed' and conrelid = 'public.contests'::regclass
  ) then
    alter table public.contests
      add constraint contests_category_allowed
      check (category in ('design', 'development', 'fitness', 'community'));
  end if;
end $$;

alter table public.contest_entries
  add column if not exists attachment_url text,
  add column if not exists reward_summary jsonb;

alter table public.hall_of_fame
  add column if not exists photo_url text,
  add column if not exists badges text[] not null default '{}',
  add column if not exists user_id uuid references auth.users(id) on delete set null,
  add column if not exists contest_entry_id uuid references public.contest_entries(id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'hall_of_fame_contest_entry_id_key' and conrelid = 'public.hall_of_fame'::regclass
  ) then
    alter table public.hall_of_fame
      add constraint hall_of_fame_contest_entry_id_key unique (contest_entry_id);
  end if;
end $$;

-- Storage bucket for contest entries, winner portraits & Hall of Fame photos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contest-media', 'contest-media', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public read contest media" on storage.objects;
create policy "Public read contest media" on storage.objects
  for select using (bucket_id = 'contest-media');

drop policy if exists "Authenticated upload own contest entry media" on storage.objects;
create policy "Authenticated upload own contest entry media" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'contest-media'
    and (storage.foldername(name))[1] = 'entries'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

drop policy if exists "Winners upload own HoF photo" on storage.objects;
create policy "Winners upload own HoF photo" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'contest-media'
    and (storage.foldername(name))[1] = 'winners'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and exists (
      select 1 from public.contest_entries ce
      where ce.user_id = (select auth.uid()) and ce.status = 'winner'
    )
  );

drop policy if exists "Winners update own HoF photo" on storage.objects;
create policy "Winners update own HoF photo" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'contest-media'
    and (storage.foldername(name))[1] = 'winners'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'contest-media'
    and (storage.foldername(name))[1] = 'winners'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

drop policy if exists "Admin manage all contest media" on storage.objects;
create policy "Admin manage all contest media" on storage.objects
  for all to authenticated
  using (bucket_id = 'contest-media' and public.is_admin())
  with check (bucket_id = 'contest-media' and public.is_admin());

-- Allow approved contest winners to submit their Hall of Fame portrait photo after selection
create or replace function public.upload_winner_hof_photo(
  p_contest_entry_id uuid,
  p_photo_url text
)
returns public.hall_of_fame
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_entry public.contest_entries;
  v_hof public.hall_of_fame;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  select * into v_entry
  from public.contest_entries
  where id = p_contest_entry_id and user_id = v_uid and status = 'winner';

  if v_entry.id is null then
    raise exception 'Only the selected winner can upload a portrait for this entry.';
  end if;

  if p_photo_url is null or p_photo_url !~ ('/storage/v1/object/public/contest-media/winners/' || v_uid::text || '/') then
    raise exception 'Invalid winner portrait path.';
  end if;

  update public.hall_of_fame
  set photo_url = p_photo_url,
      updated_at = now(),
      updated_by = v_uid
  where contest_entry_id = p_contest_entry_id
  returning * into v_hof;

  if v_hof.id is null then
    insert into public.hall_of_fame (display_name, username, category, credit, photo_url, user_id, contest_entry_id, updated_by)
    select coalesce(p.display_name, v_entry.username), v_entry.username, coalesce(c.title, 'Contest Winner'), v_entry.detail, p_photo_url, v_uid, p_contest_entry_id, v_uid
    from public.contests c
    left join public.profiles p on p.id = v_uid
    where c.id = v_entry.contest_id
    returning * into v_hof;
  end if;

  return v_hof;
end;
$$;

revoke execute on function public.upload_winner_hof_photo(uuid, text) from public, anon;
grant execute on function public.upload_winner_hof_photo(uuid, text) to authenticated;

-- 5. Manual Pro activation requests (pre-gateway bridge)
create table if not exists public.pro_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null,
  plan_choice text not null check (plan_choice in ('monthly', 'annual')),
  note text not null default '' check (length(note) <= 160),
  status text not null default 'pending' check (status in ('pending', 'approved', 'dismissed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create index if not exists pro_requests_user_status_idx on public.pro_requests (user_id, status, created_at desc);

alter table public.pro_requests enable row level security;

drop policy if exists "Users view own pro requests or admin" on public.pro_requests;
create policy "Users view own pro requests or admin" on public.pro_requests
  for select to authenticated using ((select auth.uid()) = user_id or public.is_admin());

drop policy if exists "Users insert own pro request" on public.pro_requests;
create policy "Users insert own pro request" on public.pro_requests
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and status = 'pending'
    and not exists (
      select 1 from public.pro_requests pr
      where pr.user_id = (select auth.uid()) and pr.status = 'pending'
    )
  );

drop policy if exists "Admin update pro requests" on public.pro_requests;
create policy "Admin update pro requests" on public.pro_requests
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admin delete pro requests" on public.pro_requests;
create policy "Admin delete pro requests" on public.pro_requests
  for delete to authenticated using (public.is_admin());

-- 6. Admin Promo & Prize Codes
create table if not exists public.promo_codes (
  code text primary key check (code ~ '^[A-Z0-9_-]{4,24}$'),
  pro_days int not null default 30 check (pro_days between 0 and 3650),
  grant_badges text[] not null default '{}',
  max_uses int not null default 1 check (max_uses between 1 and 10000),
  used_count int not null default 0 check (used_count >= 0),
  expires_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create table if not exists public.promo_redemptions (
  code text not null references public.promo_codes(code) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  redeemed_at timestamptz not null default now(),
  primary key (code, user_id)
);

alter table public.promo_codes enable row level security;
alter table public.promo_redemptions enable row level security;

drop policy if exists "Admin manage promo codes" on public.promo_codes;
create policy "Admin manage promo codes" on public.promo_codes
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Users view own redemptions or admin" on public.promo_redemptions;
create policy "Users view own redemptions or admin" on public.promo_redemptions
  for select to authenticated using ((select auth.uid()) = user_id or public.is_admin());

-- Seed default pricing config if absent
insert into public.app_config (key, value)
values (
  'pricing',
  jsonb_build_object(
    'monthlyLabel', '$2.99 / mo (₹199 / mo)',
    'annualLabel', '$29.99 / yr (₹1,999 / yr)',
    'trialDays', 7
  )
)
on conflict (key) do nothing;

-- 7. Atomic Reward Grant, Promo Code Redemption & Admin Lookup RPCs
create or replace function public.redeem_promo_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_code, '')));
  v_promo public.promo_codes;
  v_badges text[];
  v_new_pro_until timestamptz;
begin
  if v_uid is null then
    raise exception 'Sign in first to redeem a promo code.';
  end if;

  select * into v_promo
  from public.promo_codes
  where code = v_code
  for update;

  if v_promo.code is null or not v_promo.active then
    raise exception 'This promo code is invalid or inactive.';
  end if;

  if v_promo.expires_at is not null and v_promo.expires_at <= now() then
    raise exception 'This promo code has expired.';
  end if;

  if v_promo.used_count >= v_promo.max_uses then
    raise exception 'This promo code has reached its redemption limit.';
  end if;

  if exists (select 1 from public.promo_redemptions where code = v_code and user_id = v_uid) then
    raise exception 'You have already redeemed this code.';
  end if;

  v_badges := array(
    select distinct lower(b)
    from unnest(coalesce(v_promo.grant_badges, '{}')) as b
    where lower(b) = any(array['developer', 'designer', 'contributor', 'founder'])
  );

  perform set_config('app.bypass_profile_guard', 'on', true);

  update public.profiles
  set pro_until = case
        when v_promo.pro_days > 0 then greatest(now(), coalesce(pro_until, now())) + make_interval(days => v_promo.pro_days)
        else pro_until
      end,
      badges = array(
        select distinct x
        from unnest(coalesce(badges, '{}') || v_badges) as x
        where x = any(array['developer', 'designer', 'contributor', 'founder'])
      ),
      updated_at = now()
  where id = v_uid
  returning pro_until into v_new_pro_until;

  insert into public.promo_redemptions (code, user_id) values (v_code, v_uid);
  update public.promo_codes set used_count = used_count + 1 where code = v_code;

  return jsonb_build_object(
    'code', v_code,
    'pro_days', v_promo.pro_days,
    'pro_until', v_new_pro_until,
    'badges', v_badges
  );
end;
$$;

revoke execute on function public.redeem_promo_code(text) from public, anon;
grant execute on function public.redeem_promo_code(text) to authenticated;

create or replace function public.admin_grant_reward(
  p_target_user_id uuid default null,
  p_pro_days int default 0,
  p_badges text[] default '{}',
  p_contest_entry_id uuid default null,
  p_hof_payload jsonb default null,
  p_pro_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := auth.uid();
  v_target uuid := p_target_user_id;
  v_days int := coalesce(p_pro_days, 0);
  v_badges text[];
  v_new_pro_until timestamptz;
  v_merged_badges text[];
  v_entry public.contest_entries;
  v_profile public.profiles;
  v_hof_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Admin access required.';
  end if;

  if v_days < 0 or v_days > 3650 then
    raise exception 'Pro duration must be between 0 and 3650 days.';
  end if;

  v_badges := array(
    select distinct lower(b)
    from unnest(coalesce(p_badges, '{}')) as b
    where lower(b) = any(array['developer', 'designer', 'contributor', 'founder'])
  );

  if p_contest_entry_id is not null then
    select * into v_entry from public.contest_entries where id = p_contest_entry_id;
    if v_entry.id is null then
      raise exception 'Contest entry not found.';
    end if;
    if v_target is null then
      v_target := v_entry.user_id;
    end if;
  end if;

  perform set_config('app.bypass_profile_guard', 'on', true);

  if v_target is not null then
    update public.profiles
    set pro_until = case
          when v_days > 0 then greatest(now(), coalesce(pro_until, now())) + make_interval(days => v_days)
          else pro_until
        end,
        badges = array(
          select distinct x
          from unnest(coalesce(badges, '{}') || v_badges) as x
          where x = any(array['developer', 'designer', 'contributor', 'founder'])
        ),
        updated_at = now()
    where id = v_target
    returning * into v_profile;

    v_new_pro_until := v_profile.pro_until;
    v_merged_badges := v_profile.badges;
  else
    v_merged_badges := v_badges;
  end if;

  if p_contest_entry_id is not null then
    update public.contest_entries
    set status = 'winner',
        reward_summary = jsonb_build_object(
          'pro_days', v_days,
          'badges', v_badges,
          'granted_at', now(),
          'granted_by', v_admin
        ),
        updated_at = now(),
        updated_by = v_admin
    where id = p_contest_entry_id;
  end if;

  if p_hof_payload is not null or p_contest_entry_id is not null then
    if p_contest_entry_id is not null then
      insert into public.hall_of_fame (
        display_name, username, category, credit, photo_url, badges, user_id, contest_entry_id, updated_by
      )
      values (
        left(coalesce(nullif(trim(p_hof_payload->>'display_name'), ''), v_profile.display_name, v_entry.username, 'Winner'), 80),
        lower(regexp_replace(coalesce(nullif(trim(p_hof_payload->>'username'), ''), v_entry.username), '^@', '')),
        left(coalesce(nullif(trim(p_hof_payload->>'category'), ''), 'Contest Winner'), 50),
        left(coalesce(nullif(trim(p_hof_payload->>'credit'), ''), v_entry.detail, 'Winner recognition'), 200),
        nullif(trim(coalesce(p_hof_payload->>'photo_url', '')), ''),
        case when coalesce(array_length(v_badges, 1), 0) > 0 then v_badges else coalesce(v_merged_badges, '{}') end,
        v_target,
        p_contest_entry_id,
        v_admin
      )
      on conflict (contest_entry_id) do update
      set display_name = excluded.display_name,
          username = excluded.username,
          category = excluded.category,
          credit = excluded.credit,
          photo_url = coalesce(excluded.photo_url, public.hall_of_fame.photo_url),
          badges = excluded.badges,
          user_id = excluded.user_id,
          updated_at = now(),
          updated_by = v_admin
      returning id into v_hof_id;
    else
      insert into public.hall_of_fame (
        display_name, username, category, credit, photo_url, badges, user_id, updated_by
      )
      values (
        left(coalesce(nullif(trim(p_hof_payload->>'display_name'), ''), v_profile.display_name, 'Contributor'), 80),
        lower(regexp_replace(coalesce(nullif(trim(p_hof_payload->>'username'), ''), v_profile.username), '^@', '')),
        left(coalesce(nullif(trim(p_hof_payload->>'category'), ''), 'Community'), 50),
        left(coalesce(nullif(trim(p_hof_payload->>'credit'), ''), 'Community contribution'), 200),
        nullif(trim(coalesce(p_hof_payload->>'photo_url', '')), ''),
        case when coalesce(array_length(v_badges, 1), 0) > 0 then v_badges else coalesce(v_merged_badges, '{}') end,
        v_target,
        v_admin
      )
      returning id into v_hof_id;
    end if;
  end if;

  if p_pro_request_id is not null then
    update public.pro_requests
    set status = 'approved',
        updated_at = now(),
        updated_by = v_admin
    where id = p_pro_request_id;
  end if;

  return jsonb_build_object(
    'user_id', v_target,
    'pro_until', v_new_pro_until,
    'badges', v_merged_badges,
    'hall_of_fame_id', v_hof_id
  );
end;
$$;

revoke execute on function public.admin_grant_reward(uuid, int, text[], uuid, jsonb, uuid) from public, anon;
grant execute on function public.admin_grant_reward(uuid, int, text[], uuid, jsonb, uuid) to authenticated;

create or replace function public.admin_find_profiles(p_query text default '')
returns table (
  id uuid,
  username text,
  display_name text,
  role text,
  trial_ends_at timestamptz,
  pro_until timestamptz,
  badges text[]
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_q text := lower(regexp_replace(trim(coalesce(p_query, '')), '^@', ''));
begin
  if not public.is_admin() then
    raise exception 'Admin access required.';
  end if;

  return query
  select p.id, p.username, p.display_name, p.role, p.trial_ends_at, p.pro_until, p.badges
  from public.profiles p
  where v_q = ''
     or lower(p.username) like '%' || v_q || '%'
     or lower(p.display_name) like '%' || v_q || '%'
  order by p.updated_at desc nulls last
  limit 20;
end;
$$;

revoke execute on function public.admin_find_profiles(text) from public, anon;
grant execute on function public.admin_find_profiles(text) to authenticated;
