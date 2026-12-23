-- Additive migration; existing profiles/challenges and history are untouched.
begin;
create unique index if not exists odyssey_one_riot_account on public.odyssey_profiles ((account->>'puuid'));
create table if not exists public.odyssey_preferences (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 preferences jsonb not null default '{}'::jsonb
);
create table if not exists public.odyssey_bug_reports (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 message text not null check(length(message) between 5 and 2000),
 created_at timestamptz not null default now()
);
alter table public.odyssey_preferences enable row level security;
alter table public.odyssey_bug_reports enable row level security;
revoke all on public.odyssey_preferences,public.odyssey_bug_reports from public,anon,authenticated;
grant select,insert,update on public.odyssey_preferences to service_role;
grant select,insert on public.odyssey_bug_reports to service_role;
-- Prevent changing a linked PUUID, including concurrent first-link requests.
create or replace function public.odyssey_keep_riot_identity() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if old.account->>'puuid' is distinct from new.account->>'puuid' then raise exception 'Riot account already linked' using errcode='23505';end if;
 return new;
end $$;
revoke all on function public.odyssey_keep_riot_identity() from public,anon,authenticated;
create or replace trigger odyssey_keep_riot_identity before update on public.odyssey_profiles for each row execute function public.odyssey_keep_riot_identity();
commit;
