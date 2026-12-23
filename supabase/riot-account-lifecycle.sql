-- Install after multiplayer.sql. No existing challenge data is changed on install.
begin;
create table if not exists public.odyssey_unlinked_profiles (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 account jsonb not null,
 unlinked_at timestamptz not null default now()
);
alter table public.odyssey_unlinked_profiles enable row level security;
revoke all on public.odyssey_unlinked_profiles from public,anon,authenticated;
grant select,insert,update,delete on public.odyssey_unlinked_profiles to service_role;
alter table public.odyssey_user_challenges add column if not exists unlinked_active boolean;

-- A late challenge creation must not attach old Riot data after unlink/switch.
create or replace function public.odyssey_check_challenge_link() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a jsonb;
begin
 select account into a from public.odyssey_profiles where owner_id=new.owner_id for share;
 if a is null or a->>'puuid' is distinct from new.challenge->'account'->>'puuid' then
   raise exception 'Link the matching Riot account first' using errcode='23514';
 end if;
 return new;
end $$;
revoke all on function public.odyssey_check_challenge_link() from public,anon,authenticated;
create or replace trigger odyssey_check_challenge_link before insert on public.odyssey_user_challenges
for each row execute function public.odyssey_check_challenge_link();

-- Both transitions use a per-user transaction lock; an unsuccessful lookup or
-- duplicate Riot ID never destroys history. Account identity is Riot PUUID.
create or replace function public.odyssey_riot_link_state(p_owner uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 select jsonb_build_object('account',(select account from public.odyssey_profiles where owner_id=p_owner),
 'archivedAccount',(select account from public.odyssey_unlinked_profiles where owner_id=p_owner));
$$;
create or replace function public.odyssey_unlink_riot(p_owner uuid)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare a jsonb;
begin
 if p_owner is null then return jsonb_build_object('error','Sign in first.','status',401);end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
 -- Lock relevant lobbies before locking the profile (lobby start locks in this order).
 perform ll.id from public.odyssey_lobbies ll join public.odyssey_lobby_members m on m.lobby_id=ll.id
 where m.owner_id=p_owner and ll.status in ('waiting','active') order by ll.id for update of ll;
 select account into a from public.odyssey_profiles where owner_id=p_owner for update;
 if a is null then return public.odyssey_riot_link_state(p_owner);end if;
 insert into public.odyssey_unlinked_profiles(owner_id,account) values(p_owner,a)
 on conflict(owner_id) do update set account=excluded.account,unlinked_at=now();
 update public.odyssey_user_challenges set unlinked_active=active,active=false,revision=revision+1
 where owner_id=p_owner and unlinked_active is null;
 update public.odyssey_lobby_members m set ready=false where m.owner_id=p_owner and exists
 (select 1 from public.odyssey_lobbies l where l.id=m.lobby_id and l.status='waiting');
 delete from public.odyssey_profiles where owner_id=p_owner;
 return public.odyssey_riot_link_state(p_owner);
end $$;
create or replace function public.odyssey_link_riot(p_owner uuid,p_account jsonb,p_confirm_reset boolean default false)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare a jsonb; old_a jsonb; switching boolean; l record; next_host uuid;
begin
 if p_owner is null then return jsonb_build_object('error','Sign in first.','status',401);end if;
 if coalesce(p_account->>'puuid','')='' then return jsonb_build_object('error','Invalid Riot account.','status',400);end if;
 perform pg_advisory_xact_lock(hashtextextended(p_owner::text,0));
 select account into a from public.odyssey_profiles where owner_id=p_owner;
 if a is not null then
   if a->>'puuid'<>p_account->>'puuid' then return jsonb_build_object('error','Unlink your current Riot account first.','status',409);end if;
   return jsonb_build_object('account',a,'archivedAccount',null,'outcome','linked');
 end if;
 select account into old_a from public.odyssey_unlinked_profiles where owner_id=p_owner;
 switching:=old_a is not null and old_a->>'puuid'<>p_account->>'puuid';
 if switching and not coalesce(p_confirm_reset,false) then
   return jsonb_build_object('error','Connecting a different Riot account permanently deletes every saved challenge. Confirm to continue.','status',409);
 end if;
 -- A failed uniqueness check rolls back the entire transition, including any deletion.
 perform ll.id from public.odyssey_lobbies ll join public.odyssey_lobby_members m on m.lobby_id=ll.id
 where m.owner_id=p_owner order by ll.id for update of ll;
 insert into public.odyssey_profiles(owner_id,account) values(p_owner,p_account);
 if switching then
   -- Own challenges and normalized match history are deleted; other players' runs remain.
   delete from public.odyssey_user_challenges where owner_id=p_owner;
   for l in select ll.id,ll.host_id,ll.status from public.odyssey_lobbies ll join public.odyssey_lobby_members m on m.lobby_id=ll.id where m.owner_id=p_owner loop
     delete from public.odyssey_lobby_members where lobby_id=l.id and owner_id=p_owner;
     select owner_id into next_host from public.odyssey_lobby_members where lobby_id=l.id order by joined_at,owner_id limit 1;
     if next_host is null then
       delete from public.odyssey_lobbies where id=l.id;
     elsif l.host_id=p_owner then
       update public.odyssey_lobbies set host_id=next_host where id=l.id;
     end if;
     if l.status='active' and not exists(select 1 from public.odyssey_lobby_members where lobby_id=l.id and forfeited_at is null) then
       update public.odyssey_lobbies set status='cancelled',ended_at=now() where id=l.id;
     end if;
   end loop;
 elsif old_a is not null then
   update public.odyssey_user_challenges c set
      active=c.unlinked_active and (c.lobby_id is null or exists(select 1 from public.odyssey_lobbies ll where ll.id=c.lobby_id and ll.status='active')),
      unlinked_active=null,revision=c.revision+1,next_sync=case when c.unlinked_active then now() else c.next_sync end
   where c.owner_id=p_owner and c.unlinked_active is not null;
 end if;
 delete from public.odyssey_unlinked_profiles where owner_id=p_owner;
 return jsonb_build_object('account',p_account,'archivedAccount',null,'outcome',case when switching then 'reset' when old_a is not null then 'restored' else 'linked' end);
exception when unique_violation then
 return jsonb_build_object('error','This Riot account is already linked to another Rift Odyssea account.','status',409);
end $$;

create or replace function public.odyssey_hydrate_challenge(p_id uuid,p_owner uuid)
returns jsonb language sql stable set search_path=public,pg_temp as $$
 select to_jsonb(c)||jsonb_build_object('challenge',c.challenge||jsonb_build_object('matches',
 coalesce(nullif(c.challenge->'matches','null'::jsonb),'{}'::jsonb)||
 coalesce((select jsonb_object_agg(m.match_id,m.summary) from public.odyssey_challenge_matches m where m.challenge_id=c.id),'{}'::jsonb)))
 from public.odyssey_user_challenges c where c.id=p_id and c.unlinked_active is null and (p_owner is null or c.owner_id=p_owner);
$$;
create or replace function public.odyssey_list_challenges(p_owner uuid,p_detail uuid)
returns jsonb language sql stable set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(case when c.id=p_detail or c.progress is null then to_jsonb(c)
 else to_jsonb(c)||jsonb_build_object('challenge',(c.challenge-'roster'-'matches')||jsonb_build_object('rosterCount',jsonb_array_length(c.challenge->'roster')),'progress',c.progress-'slots'-'activity') end order by c.created_at desc),'[]'::jsonb)
 from (select * from public.odyssey_user_challenges where owner_id=p_owner and lobby_id is null and unlinked_active is null order by created_at desc limit 100)c;
$$;
create or replace function public.odyssey_commit_challenge(p_id uuid,p_owner uuid,p_revision integer,p_changes jsonb,p_new_matches jsonb,p_progress jsonb)
returns jsonb language plpgsql set search_path=public,pg_temp as $$
declare r public.odyssey_user_challenges%rowtype;
begin
 select * into r from public.odyssey_user_challenges c where c.id=p_id and (p_owner is null or c.owner_id=p_owner) and c.revision=p_revision and c.unlinked_active is null for update;
 if not found then return null;end if;
 insert into public.odyssey_challenge_matches(challenge_id,match_id,summary)
 select p_id,m.key,m.value from jsonb_each(coalesce(nullif(r.challenge->'matches','null'::jsonb),'{}'::jsonb)||coalesce(p_new_matches,'{}'::jsonb)) m
 on conflict(challenge_id,match_id) do update set summary=excluded.summary;
 update public.odyssey_user_challenges set
 challenge=(p_changes->'challenge')-'matches',progress=p_progress,
 revision=p_revision+1,active=coalesce((p_changes->>'active')::boolean,r.active),
 cursor=coalesce((p_changes->>'cursor')::bigint,r.cursor),scan=nullif(p_changes->'scan','null'::jsonb),
 next_sync=(p_changes->>'next_sync')::timestamptz,sync_error=p_changes->>'sync_error',
 idle_checks=coalesce((p_changes->>'idle_checks')::integer,r.idle_checks)
 where id=p_id returning * into r;
 return to_jsonb(r);
end $$;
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
 if p_action<>'finish' and not exists(select 1 from public.odyssey_profiles p where p.owner_id=p_owner and p.account->>'puuid'=m.account->>'puuid') then return jsonb_build_object('error','Link your Riot account first.','status',409);end if;
 if p_action='ready' and l.status='waiting' and p_ready is not null then
  update public.odyssey_lobby_members set ready=p_ready where lobby_id=l.id and owner_id=p_owner;
 elsif p_action='start' then
  if l.host_id<>p_owner then return jsonb_build_object('error','Only the host can start the challenge.','status',403);end if;
  if l.status<>'waiting' or (select count(*) from public.odyssey_lobby_members where lobby_id=l.id)<2 or exists(select 1 from public.odyssey_lobby_members where lobby_id=l.id and not ready) or exists(select 1 from public.odyssey_lobby_members lm where lm.lobby_id=l.id and not exists(select 1 from public.odyssey_profiles p where p.owner_id=lm.owner_id and p.account->>'puuid'=lm.account->>'puuid')) then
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
 where exists(select 1 from public.odyssey_profiles p where p.owner_id=p_owner)
 order by l.created_at desc limit 50)x;
$$;
create or replace function public.odyssey_lobby_snapshot(p_owner uuid,p_id uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 select to_jsonb(l)||jsonb_build_object('members',coalesce((select jsonb_agg(
 jsonb_build_object('owner_id',m.owner_id,'account',m.account,'ready',m.ready,'forfeited_at',m.forfeited_at,'joined_at',m.joined_at,
 'run',case when c.id is null then null else to_jsonb(c)||case when l.config->>'mode'='coop' or c.progress is null then jsonb_build_object('challenge',c.challenge||jsonb_build_object('matches',coalesce(c.challenge->'matches','{}'::jsonb)||coalesce((select jsonb_object_agg(cm.match_id,cm.summary) from public.odyssey_challenge_matches cm where cm.challenge_id=c.id),'{}'::jsonb))) else '{}'::jsonb end end)
 order by m.joined_at,m.owner_id) from public.odyssey_lobby_members m left join public.odyssey_user_challenges c on c.lobby_id=m.lobby_id and c.owner_id=m.owner_id where m.lobby_id=l.id),'[]'::jsonb))
 from public.odyssey_lobbies l where l.id=p_id and exists(select 1 from public.odyssey_profiles p where p.owner_id=p_owner) and exists(select 1 from public.odyssey_lobby_members m where m.lobby_id=l.id and m.owner_id=p_owner);
$$;

revoke all on function public.odyssey_riot_link_state(uuid),public.odyssey_unlink_riot(uuid),public.odyssey_link_riot(uuid,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.odyssey_riot_link_state(uuid),public.odyssey_unlink_riot(uuid),public.odyssey_link_riot(uuid,jsonb,boolean) to service_role;
commit;
