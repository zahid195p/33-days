-- 33 Days — database schema. Run once in the Supabase SQL editor.

create table if not exists public.days (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);

create table if not exists public.state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.push_subs (
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  sub jsonb not null,
  tz text not null default 'UTC',
  created_at timestamptz not null default now(),
  primary key (user_id, endpoint)
);

alter table public.days enable row level security;
alter table public.state enable row level security;
alter table public.push_subs enable row level security;

create policy "own days" on public.days
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own state" on public.state
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own subs" on public.push_subs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
