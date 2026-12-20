-- Add optional phone column, sync username/name/phone into auth.users metadata,
-- and surface phone in admin_find_profiles.

alter table public.profiles
  add column if not exists phone text;

create or replace function public.sync_profile_to_auth_metadata()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update auth.users
  set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
    || jsonb_strip_nulls(jsonb_build_object(
      'username', new.username,
      'full_name', nullif(new.display_name, ''),
      'name', nullif(new.display_name, ''),
      'phone_number', nullif(new.phone, '')
    ))
  where id = new.id;
  return new;
end;
$$;

drop trigger if exists trg_sync_profile_to_auth_metadata on public.profiles;
create trigger trg_sync_profile_to_auth_metadata
  after insert or update of username, display_name, phone on public.profiles
  for each row execute function public.sync_profile_to_auth_metadata();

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
  v_phone text := nullif(left(regexp_replace(coalesce(new.raw_user_meta_data->>'phone_number', new.phone, ''), '[^0-9+() -]', '', 'g'), 24), '');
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

  insert into public.profiles (id, username, display_name, phone, trial_started_at, trial_ends_at)
  values (
    new.id,
    left(base_username, 11) || '_' || left(replace(new.id::text, '-', ''), 8),
    left(coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), nullif(new.raw_user_meta_data->>'name', ''), 'Athlete'), 80),
    v_phone,
    v_trial_start,
    v_trial_end
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop function if exists public.admin_find_profiles(text);
create or replace function public.admin_find_profiles(p_query text default '')
returns table (
  id uuid,
  username text,
  display_name text,
  phone text,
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
  select p.id, p.username, p.display_name, p.phone, p.role, p.trial_ends_at, p.pro_until, p.badges
  from public.profiles p
  where v_q = ''
     or lower(p.username) like '%' || v_q || '%'
     or lower(p.display_name) like '%' || v_q || '%'
     or lower(coalesce(p.phone, '')) like '%' || v_q || '%'
  order by p.updated_at desc nulls last
  limit 20;
end;
$$;

revoke all on function public.admin_find_profiles(text) from public, anon;
grant execute on function public.admin_find_profiles(text) to authenticated;

update auth.users u
set raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}'::jsonb)
  || jsonb_strip_nulls(jsonb_build_object(
    'username', p.username,
    'full_name', nullif(p.display_name, ''),
    'name', nullif(p.display_name, ''),
    'phone_number', nullif(p.phone, '')
  ))
from public.profiles p
where p.id = u.id;
