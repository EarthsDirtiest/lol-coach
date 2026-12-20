-- Run once before enabling AUTH_ENABLED on the Worker.
-- Legacy challenges remain in odyssey_challenges, safely separated.
begin;
create table if not exists public.odyssey_user_challenges (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  challenge jsonb not null,
  revision integer not null default 0,
  active boolean not null default true,
  cursor bigint not null default 0,
  scan jsonb,
  next_sync timestamptz not null default now(),
  sync_error text,
  created_at timestamptz not null default now()
);
create index if not exists odyssey_user_due_idx on public.odyssey_user_challenges(next_sync) where active;
create index if not exists odyssey_user_owner_idx on public.odyssey_user_challenges(owner_id,created_at desc);
create table if not exists public.odyssey_profiles (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  account jsonb not null,
  linked_at timestamptz not null default now()
);
alter table public.odyssey_user_challenges enable row level security;
alter table public.odyssey_profiles enable row level security;
revoke all on public.odyssey_user_challenges,public.odyssey_profiles from public,anon,authenticated;
grant select,insert,update,delete on public.odyssey_user_challenges,public.odyssey_profiles to service_role;
commit;
