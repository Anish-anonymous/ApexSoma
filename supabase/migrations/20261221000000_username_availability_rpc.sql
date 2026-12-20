-- Migration: Server-side username availability check RPC for first-login setup and settings.
create or replace function public.is_username_available(p_username text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_clean text := lower(regexp_replace(trim(coalesce(p_username, '')), '^@', ''));
begin
  if v_clean !~ '^[a-z0-9_]{3,20}$' then
    return false;
  end if;

  return not exists (
    select 1
    from public.profiles p
    where lower(p.username) = v_clean
      and (auth.uid() is null or p.id <> auth.uid())
  );
end;
$$;

revoke execute on function public.is_username_available(text) from public, anon;
grant execute on function public.is_username_available(text) to authenticated;
