-- Security & Performance Hardening from Supabase Advisors
revoke execute on function public.guard_profile_privileged_columns() from public, anon, authenticated;

create index if not exists email_trials_first_user_id_idx on public.email_trials (first_user_id);
create index if not exists hall_of_fame_user_id_idx on public.hall_of_fame (user_id);
create index if not exists promo_redemptions_user_id_idx on public.promo_redemptions (user_id);
