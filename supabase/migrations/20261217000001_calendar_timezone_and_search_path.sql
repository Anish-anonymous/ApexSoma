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
