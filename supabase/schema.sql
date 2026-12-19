-- Run once in Supabase SQL editor. No public or authenticated-client access.
create table if not exists public.odyssey_challenges (
  id uuid primary key,
  challenge jsonb not null,
  revision integer not null default 0,
  active boolean not null default true,
  cursor bigint not null default 0,
  scan jsonb,
  next_sync timestamptz not null default now(),
  sync_error text,
  created_at timestamptz not null default now()
);
create index if not exists odyssey_due_idx on public.odyssey_challenges(next_sync) where active;
alter table public.odyssey_challenges enable row level security;
revoke all on public.odyssey_challenges from public, anon, authenticated;
grant select, insert, update, delete on public.odyssey_challenges to service_role;
