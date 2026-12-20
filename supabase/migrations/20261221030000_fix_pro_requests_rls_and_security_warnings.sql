-- 1. Fix pro_requests infinite-recursion / self-query INSERT policy.
-- Enforce at most one pending request per user via partial unique index instead.
drop policy if exists "Users insert own pro request" on public.pro_requests;
create unique index if not exists pro_requests_one_pending_per_user
  on public.pro_requests (user_id)
  where status = 'pending';

create policy "Users insert own pro request"
  on public.pro_requests
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and status = 'pending'
  );

-- 2. Resolve WARN: public_bucket_allows_listing on contest-media.
drop policy if exists "Public read contest media" on storage.objects;

-- 3. Resolve WARN: anon_security_definer_function_executable on trigger functions & is_admin().
revoke execute on function public.sync_profile_to_auth_metadata() from public, anon, authenticated;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
revoke execute on function public.handle_new_user_profile() from public, anon, authenticated;
