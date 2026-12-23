-- Multiplayer is additive; existing solo runs retain their history.
begin;
create table if not exists public.odyssey_lobbies (
 id uuid primary key default gen_random_uuid(),
 host_id uuid not null references auth.users(id) on delete cascade,
 code text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),
 config jsonb not null,
 status text not null default 'waiting' check(status in ('waiting','active','finished','cancelled')),
 created_at timestamptz not null default now(), started_at timestamptz, ended_at timestamptz
);
create table if not exists public.odyssey_lobby_members (
 lobby_id uuid not null references public.odyssey_lobbies(id) on delete cascade,
 owner_id uuid not null references auth.users(id) on delete cascade,
 account jsonb not null, ready boolean not null default false,
 joined_at timestamptz not null default now(), forfeited_at timestamptz,
 primary key(lobby_id,owner_id)
);
create index if not exists odyssey_lobby_members_owner_idx on public.odyssey_lobby_members(owner_id,lobby_id);
create index if not exists odyssey_lobbies_host_idx on public.odyssey_lobbies(host_id);
alter table public.odyssey_user_challenges add column if not exists lobby_id uuid references public.odyssey_lobbies(id) on delete cascade;
create unique index if not exists odyssey_lobby_run_idx on public.odyssey_user_challenges(lobby_id,owner_id) where lobby_id is not null;
alter table public.odyssey_lobbies enable row level security;
alter table public.odyssey_lobby_members enable row level security;
revoke all on public.odyssey_lobbies,public.odyssey_lobby_members from public,anon,authenticated;
grant select,insert,update,delete on public.odyssey_lobbies,public.odyssey_lobby_members to service_role;

-- All mutations serialize on the lobby row. Only the authenticated Worker may call this RPC.
create or replace function public.odyssey_lobby_action(p_owner uuid,p_action text,p_id uuid default null,p_code text default null,p_config jsonb default null,p_ready boolean default null)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare l public.odyssey_lobbies%rowtype; a jsonb; m public.odyssey_lobby_members%rowtype; t timestamptz; ms bigint; run_id uuid;
begin
 if p_owner is null then return jsonb_build_object('error','Sign in first.','status',401);end if;
 if p_action in ('create','join') then
  perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
  select account into a from public.odyssey_profiles where owner_id=p_owner;
  if a is null then return jsonb_build_object('error','Link a Riot account first.','status',400);end if;
  if p_action='join' then
   select * into l from public.odyssey_lobbies where code=p_code for update;
   if not found or l.status<>'waiting' then return jsonb_build_object('error','Invite code is invalid or the lobby is closed.','status',404);end if;
   if exists(select 1 from public.odyssey_lobby_members where lobby_id=l.id and owner_id=p_owner) then return jsonb_build_object('id',l.id);end if;
  end if;
  if (select count(*) from public.odyssey_lobby_members lm join public.odyssey_lobbies ll on ll.id=lm.lobby_id where lm.owner_id=p_owner and lm.forfeited_at is null and ll.status in ('waiting','active'))>=5 then
   return jsonb_build_object('error','You can have up to five open multiplayer lobbies.','status',409);end if;
  if p_action='create' then
   if p_config is null or p_config->>'mode' not in ('race','coop') or jsonb_array_length(p_config->'roster') not between 1 and 300 then return jsonb_build_object('error','Invalid lobby rules.','status',400);end if;
   insert into public.odyssey_lobbies(host_id,config) values(p_owner,p_config) returning * into l;
  elsif (select count(*) from public.odyssey_lobby_members where lobby_id=l.id)>=8 then return jsonb_build_object('error','Lobby is full (8 players).','status',409);end if;
  insert into public.odyssey_lobby_members(lobby_id,owner_id,account) values(l.id,p_owner,a);
  return jsonb_build_object('id',l.id);
 end if;
 select * into l from public.odyssey_lobbies where id=p_id for update;
 if not found then return jsonb_build_object('error','Lobby not found.','status',404);end if;
 select * into m from public.odyssey_lobby_members where lobby_id=l.id and owner_id=p_owner;
 if not found then return jsonb_build_object('error','Lobby not found.','status',404);end if;
 if p_action='ready' and l.status='waiting' and p_ready is not null then
  update public.odyssey_lobby_members set ready=p_ready where lobby_id=l.id and owner_id=p_owner;
 elsif p_action='start' then
  if l.host_id<>p_owner then return jsonb_build_object('error','Only the host can start the challenge.','status',403);end if;
  if l.status<>'waiting' or (select count(*) from public.odyssey_lobby_members where lobby_id=l.id)<2 or exists(select 1 from public.odyssey_lobby_members where lobby_id=l.id and not ready) then
   return jsonb_build_object('error','At least two players must be ready before starting.','status',409);end if;
  t:=clock_timestamp();ms:=floor(extract(epoch from t)*1000)::bigint;
  update public.odyssey_lobbies set status='active',started_at=t where id=l.id;
  for m in select * from public.odyssey_lobby_members where lobby_id=l.id loop
   run_id:=gen_random_uuid();
   insert into public.odyssey_user_challenges(id,owner_id,lobby_id,challenge,next_sync)
   values(run_id,m.owner_id,l.id,jsonb_build_object('id',run_id,'type','az','name',l.config->>'name','status','active','account',m.account,'patch',l.config->>'patch','startedAt',ms,'rules',l.config->'rules','roster',l.config->'roster','pool',l.config->'pool','matches','{}'::jsonb,'pauses','[]'::jsonb,'skips','[]'::jsonb,'lastSync',null,'lobbyId',l.id),t);
  end loop;
 elsif p_action='leave' and l.status='waiting' then
  if l.host_id=p_owner then update public.odyssey_lobbies set status='cancelled',ended_at=now() where id=l.id;
  else delete from public.odyssey_lobby_members where lobby_id=l.id and owner_id=p_owner;end if;
  return jsonb_build_object('id',l.id,'left',true);
 elsif p_action='leave' and l.status='active' and m.forfeited_at is null then
  update public.odyssey_lobby_members set forfeited_at=clock_timestamp() where lobby_id=l.id and owner_id=p_owner;
  update public.odyssey_user_challenges set active=false,revision=revision+1 where lobby_id=l.id and owner_id=p_owner;
  if not exists(select 1 from public.odyssey_lobby_members where lobby_id=l.id and forfeited_at is null) then update public.odyssey_lobbies set status='cancelled',ended_at=now() where id=l.id;end if;
 elsif p_action='finish' and l.status='active' then
  -- Only Worker-internal match evaluation invokes finish; no browser action accepts it.
  update public.odyssey_lobbies set status='finished',ended_at=clock_timestamp() where id=l.id;
  update public.odyssey_user_challenges set active=false,revision=revision+1 where lobby_id=l.id;
 elsif p_action='finish' and l.status='finished' then null;
 else return jsonb_build_object('error','This action is not available in the current lobby state.','status',409);
 end if;
 return jsonb_build_object('id',l.id);
end $$;

create or replace function public.odyssey_lobby_list(p_owner uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) from (
 select l.id,l.status,l.created_at,l.started_at,l.config->>'name' as name,l.config->>'mode' as mode,
 (select count(*) from public.odyssey_lobby_members m where m.lobby_id=l.id) as players
 from public.odyssey_lobbies l join public.odyssey_lobby_members me on me.lobby_id=l.id and me.owner_id=p_owner
 order by l.created_at desc limit 50)x;
$$;
create or replace function public.odyssey_lobby_snapshot(p_owner uuid,p_id uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 select to_jsonb(l)||jsonb_build_object('members',coalesce((select jsonb_agg(
 jsonb_build_object('owner_id',m.owner_id,'account',m.account,'ready',m.ready,'forfeited_at',m.forfeited_at,'joined_at',m.joined_at,
 'run',case when c.id is null then null else to_jsonb(c)||case when l.config->>'mode'='coop' or c.progress is null then jsonb_build_object('challenge',c.challenge||jsonb_build_object('matches',coalesce(c.challenge->'matches','{}'::jsonb)||coalesce((select jsonb_object_agg(cm.match_id,cm.summary) from public.odyssey_challenge_matches cm where cm.challenge_id=c.id),'{}'::jsonb))) else '{}'::jsonb end end)
 order by m.joined_at,m.owner_id) from public.odyssey_lobby_members m left join public.odyssey_user_challenges c on c.lobby_id=m.lobby_id and c.owner_id=m.owner_id where m.lobby_id=l.id),'[]'::jsonb))
 from public.odyssey_lobbies l where l.id=p_id and exists(select 1 from public.odyssey_lobby_members m where m.lobby_id=l.id and m.owner_id=p_owner);
$$;
-- Solo dashboard does not include internal multiplayer collectors; existing solo RPC otherwise unchanged.
create or replace function public.odyssey_list_challenges(p_owner uuid,p_detail uuid)
returns jsonb language sql stable set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(case when c.id=p_detail or c.progress is null then to_jsonb(c)
 else to_jsonb(c)||jsonb_build_object('challenge',(c.challenge-'roster'-'matches')||jsonb_build_object('rosterCount',jsonb_array_length(c.challenge->'roster')),'progress',c.progress-'slots'-'activity') end order by c.created_at desc),'[]'::jsonb)
 from (select * from public.odyssey_user_challenges where owner_id=p_owner and lobby_id is null order by created_at desc limit 100)c;
$$;
revoke all on function public.odyssey_lobby_action(uuid,text,uuid,text,jsonb,boolean),public.odyssey_lobby_list(uuid),public.odyssey_lobby_snapshot(uuid,uuid) from public,anon,authenticated;
grant execute on function public.odyssey_lobby_action(uuid,text,uuid,text,jsonb,boolean),public.odyssey_lobby_list(uuid),public.odyssey_lobby_snapshot(uuid,uuid) to service_role;
commit;
