alter table public.user_preferences
  add column if not exists daily_habits jsonb not null default '{"water":false,"steps":false,"proteinFirst":false,"sleep":false}'::jsonb,
  add column if not exists habits_date date,
  add column if not exists workout_progress jsonb not null default '{}'::jsonb;
