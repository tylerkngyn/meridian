-- Geography Quiz: Supabase schema
-- Run this in the Supabase SQL Editor after enabling Email + Anonymous auth
-- (Authentication → Providers).

-- Game sessions: one row per completed quiz attempt
create table if not exists public.game_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  total_questions integer not null check (total_questions > 0),
  correct_answers integer not null check (correct_answers >= 0 and correct_answers <= total_questions),
  missed_country_codes text[] not null default '{}',
  asked_country_codes text[] not null default '{}',
  content_mode text not null default 'countries'
    check (content_mode in ('countries', 'capitals'))
);

-- Existing projects: add asked codes / content mode if the table already exists
alter table public.game_sessions
  add column if not exists asked_country_codes text[] not null default '{}';

alter table public.game_sessions
  add column if not exists content_mode text not null default 'countries';

-- Harden content_mode constraint for older deployments that just gained the column
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'game_sessions_content_mode_check'
      and conrelid = 'public.game_sessions'::regclass
  ) then
    alter table public.game_sessions
      add constraint game_sessions_content_mode_check
      check (content_mode in ('countries', 'capitals'));
  end if;
end $$;

create index if not exists game_sessions_user_id_idx
  on public.game_sessions (user_id);

create index if not exists game_sessions_created_at_idx
  on public.game_sessions (created_at desc);

create index if not exists game_sessions_content_mode_idx
  on public.game_sessions (content_mode);

-- Row Level Security: users can only read/write their own sessions
alter table public.game_sessions enable row level security;

drop policy if exists "Users can insert own sessions" on public.game_sessions;
create policy "Users can insert own sessions"
  on public.game_sessions
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can read own sessions" on public.game_sessions;
create policy "Users can read own sessions"
  on public.game_sessions
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can delete own sessions" on public.game_sessions;
create policy "Users can delete own sessions"
  on public.game_sessions
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- Blitz sessions: timed country/capital-naming runs
create table if not exists public.blitz_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  score integer not null check (score >= 0 and score <= total),
  total integer not null check (total > 0),
  elapsed_ms integer not null check (elapsed_ms >= 0),
  completed boolean not null default false,
  named_country_codes text[] not null default '{}',
  content_mode text not null default 'countries'
    check (content_mode in ('countries', 'capitals'))
);

alter table public.blitz_sessions
  add column if not exists content_mode text not null default 'countries';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'blitz_sessions_content_mode_check'
      and conrelid = 'public.blitz_sessions'::regclass
  ) then
    alter table public.blitz_sessions
      add constraint blitz_sessions_content_mode_check
      check (content_mode in ('countries', 'capitals'));
  end if;
end $$;

create index if not exists blitz_sessions_user_id_idx
  on public.blitz_sessions (user_id);

create index if not exists blitz_sessions_content_mode_idx
  on public.blitz_sessions (content_mode);

alter table public.blitz_sessions enable row level security;

drop policy if exists "Users can insert own blitz sessions" on public.blitz_sessions;
create policy "Users can insert own blitz sessions"
  on public.blitz_sessions
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can read own blitz sessions" on public.blitz_sessions;
create policy "Users can read own blitz sessions"
  on public.blitz_sessions
  for select
  to authenticated
  using (auth.uid() = user_id);

-- Optional: aggregated miss counts view for heatmap dashboards
create or replace view public.user_miss_stats
with (security_invoker = true)
as
select
  user_id,
  coalesce(nullif(content_mode, ''), 'countries') as content_mode,
  unnest(missed_country_codes) as country_code,
  count(*)::integer as miss_count
from public.game_sessions
group by user_id, coalesce(nullif(content_mode, ''), 'countries'), country_code;

create or replace view public.user_ask_stats
with (security_invoker = true)
as
select
  user_id,
  coalesce(nullif(content_mode, ''), 'countries') as content_mode,
  unnest(asked_country_codes) as country_code,
  count(*)::integer as ask_count
from public.game_sessions
group by user_id, coalesce(nullif(content_mode, ''), 'countries'), country_code;
