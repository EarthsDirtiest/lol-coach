-- Private pilot approvals. Only the server-side service role can read/write.
begin;
create table if not exists public.odyssey_account_approvals (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  approved_at timestamptz not null default now()
);
alter table public.odyssey_account_approvals enable row level security;
revoke all on public.odyssey_account_approvals from public,anon,authenticated;
grant select,insert on public.odyssey_account_approvals to service_role;
-- Intentionally expose only these fields of auth.users to the service role.
-- The Worker additionally verifies administrator identity before listing registrations.
create or replace view public.odyssey_registrations as
select u.id as owner_id,u.email,u.created_at,u.email_confirmed_at,
       (a.owner_id is not null) as approved
from auth.users u left join public.odyssey_account_approvals a on a.owner_id=u.id;
revoke all on public.odyssey_registrations from public,anon,authenticated;
grant select on public.odyssey_registrations to service_role;
commit;
