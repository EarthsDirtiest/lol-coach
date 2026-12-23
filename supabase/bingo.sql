-- Bingo extends the existing, service-role-only lobby RPCs. Existing lobbies and runs stay intact.
begin;
create or replace function public.odyssey_lobby_action(p_owner uuid,p_action text,p_id uuid default null,p_code text default null,p_config jsonb default null,p_ready boolean default null)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare l public.odyssey_lobbies%rowtype; a jsonb; m public.odyssey_lobby_members%rowtype; t timestamptz; ms bigint; run_id uuid; board jsonb; player_board jsonb; board_size int; first_finish bigint; winners jsonb;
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
   if p_config->>'type'='bingo' and (p_config->>'mode'<>'race' or coalesce(p_config->'bingo'->>'size','') not in ('3','4','5') or coalesce(p_config->'bingo'->>'pattern','') not in ('classic','double','corners','cross','blackout') or coalesce(p_config->'bingo'->>'layout','') not in ('shared','randomized') or coalesce(p_config->'bingo'->>'joker','') not in ('true','false') or p_config->'rules'->>'condition'<>'wins' or p_config->'rules'->>'target'<>'1') then return jsonb_build_object('error','Invalid bingo configuration.','status',400);end if;
   insert into public.odyssey_lobbies(host_id,config) values(p_owner,p_config) returning * into l;
  elsif (select count(*) from public.odyssey_lobby_members where lobby_id=l.id)>=8 then return jsonb_build_object('error','Lobby is full (8 players).','status',409);end if;
  insert into public.odyssey_lobby_members(lobby_id,owner_id,account) values(l.id,p_owner,a);
  return jsonb_build_object('id',l.id);
 end if;
 select * into l from public.odyssey_lobbies where id=p_id for update;
 if not found then return jsonb_build_object('error','Lobby not found.','status',404);end if;
 select * into m from public.odyssey_lobby_members where lobby_id=l.id and owner_id=p_owner;
 if not found then return jsonb_build_object('error','Lobby not found.','status',404);end if;
 if p_action not in ('finish','settle') and not exists(select 1 from public.odyssey_profiles p where p.owner_id=p_owner and p.account->>'puuid'=m.account->>'puuid') then return jsonb_build_object('error','Link your Riot account first.','status',409);end if;
 if p_action='ready' and l.status='waiting' and p_ready is not null then
  update public.odyssey_lobby_members set ready=p_ready where lobby_id=l.id and owner_id=p_owner;
 elsif p_action='start' then
  if l.host_id<>p_owner then return jsonb_build_object('error','Only the host can start the challenge.','status',403);end if;
  if l.status<>'waiting' or (select count(*) from public.odyssey_lobby_members where lobby_id=l.id)<2 or exists(select 1 from public.odyssey_lobby_members where lobby_id=l.id and not ready) or exists(select 1 from public.odyssey_lobby_members lm where lm.lobby_id=l.id and not exists(select 1 from public.odyssey_profiles p where p.owner_id=lm.owner_id and p.account->>'puuid'=lm.account->>'puuid')) then
   return jsonb_build_object('error','At least two players must be ready before starting.','status',409);end if;
  if l.config->>'type'='bingo' then
   board_size:=(l.config->'bingo'->>'size')::int;
   -- One common eligible pool: exclude every participant's disabled/unowned champions.
   -- The random draw and each layout are generated inside this locked transaction.
   select jsonb_agg(x.champ order by x.draw) into board from (
    select c.value as champ,random() as draw from jsonb_array_elements(l.config->'roster') c
    where not exists(select 1 from public.odyssey_lobby_members lm join public.odyssey_preferences p on p.owner_id=lm.owner_id
      where lm.lobby_id=l.id and ((p.preferences->'champions'->(c.value->>'key')->>'disabled')='true' or (p.preferences->'champions'->(c.value->>'key')->>'ownership')='unowned'))
    order by draw limit board_size*board_size)x;
   if coalesce(jsonb_array_length(board),0)<>board_size*board_size then return jsonb_build_object('error','Not enough champions are enabled by every player for this bingo board. Enable more champions in My Champions or create a smaller board.','status',409);end if;
   l.config:=jsonb_set(l.config,'{roster}',board);
  end if;
  t:=clock_timestamp();ms:=floor(extract(epoch from t)*1000)::bigint;
  update public.odyssey_lobbies set status='active',started_at=t,config=l.config where id=l.id;
  for m in select * from public.odyssey_lobby_members where lobby_id=l.id loop
   run_id:=gen_random_uuid();
   player_board:=l.config->'roster';
   if l.config->>'type'='bingo' and l.config->'bingo'->>'layout'='randomized' then
     select jsonb_agg(c.value order by random()) into player_board from jsonb_array_elements(l.config->'roster') c;
   end if;
   insert into public.odyssey_user_challenges(id,owner_id,lobby_id,challenge,next_sync)
   values(run_id,m.owner_id,l.id,jsonb_build_object('id',run_id,'type',coalesce(l.config->>'type','az'),'name',l.config->>'name','status','active','account',m.account,'patch',l.config->>'patch','startedAt',ms,'rules',l.config->'rules','roster',player_board,'pool',l.config->'pool','matches','{}'::jsonb,'pauses','[]'::jsonb,'skips','[]'::jsonb,'lastSync',null,'lobbyId',l.id)||case when l.config->>'type'='bingo' then jsonb_build_object('bingo',l.config->'bingo') else '{}'::jsonb end,t);
  end loop;
 elsif p_action='leave' and l.status='waiting' then
  if l.host_id=p_owner then update public.odyssey_lobbies set status='cancelled',ended_at=now() where id=l.id;
  else delete from public.odyssey_lobby_members where lobby_id=l.id and owner_id=p_owner;end if;
  return jsonb_build_object('id',l.id,'left',true);
 elsif p_action='leave' and l.status='active' and m.forfeited_at is null then
  update public.odyssey_lobby_members set forfeited_at=clock_timestamp() where lobby_id=l.id and owner_id=p_owner;
  update public.odyssey_user_challenges set active=false,revision=revision+1 where lobby_id=l.id and owner_id=p_owner;
  if not exists(select 1 from public.odyssey_lobby_members where lobby_id=l.id and forfeited_at is null) then update public.odyssey_lobbies set status='cancelled',ended_at=now() where id=l.id;end if;
 elsif p_action='settle' and l.status='active' and l.config->>'type'='bingo' then
  -- A provisional winner prompts currently active opponents to sync soon. Do this
  -- at most once per earlier winning time, and don't disturb a claimed scan or errors.
  select min((c.progress->>'completedAt')::bigint) into first_finish
   from public.odyssey_user_challenges c join public.odyssey_lobby_members lm on lm.lobby_id=c.lobby_id and lm.owner_id=c.owner_id
   where c.lobby_id=l.id and lm.forfeited_at is null and c.unlinked_active is null and c.progress->>'finished'='true';
  if first_finish is not null then
   if (l.config->>'settleAt')::bigint is distinct from first_finish then update public.odyssey_lobbies set config=jsonb_set(config,'{settleAt}',to_jsonb(first_finish)) where id=l.id;end if;
   update public.odyssey_user_challenges c set next_sync=least(c.next_sync,greatest(now(),to_timestamp(ceil((first_finish+120000)/1000.0)),coalesce(c.last_attempt+interval '3 minutes',now())))
   where c.lobby_id=l.id and c.active and c.scan is null and c.sync_error is null and c.cursor*1000<first_finish+120000
    and c.next_sync>greatest(now(),to_timestamp(ceil((first_finish+120000)/1000.0)),coalesce(c.last_attempt+interval '3 minutes',now()));
  end if;
 elsif p_action='finish' and l.status='active' then
  -- Only Worker-internal match evaluation invokes finish; no browser action accepts it.
  -- Recheck bingo settlement while holding the lobby and run rows to prevent stale decisions.
  if l.config->>'type'='bingo' then
   perform c.id from public.odyssey_user_challenges c where c.lobby_id=l.id order by c.id for update;
   select min((c.progress->>'completedAt')::bigint) into first_finish from public.odyssey_user_challenges c join public.odyssey_lobby_members lm on lm.lobby_id=c.lobby_id and lm.owner_id=c.owner_id where c.lobby_id=l.id and lm.forfeited_at is null and c.unlinked_active is null and c.progress->>'finished'='true';
   if first_finish is null or exists(select 1 from public.odyssey_user_challenges c join public.odyssey_lobby_members lm on lm.lobby_id=c.lobby_id and lm.owner_id=c.owner_id where c.lobby_id=l.id and lm.forfeited_at is null and c.unlinked_active is null and (c.scan is not null or not ((not c.active and coalesce(c.progress->>'finished','false')='true') or c.cursor*1000>=first_finish+120000))) then
    return jsonb_build_object('error','Waiting for all contenders’ verified match history.','status',409);
   end if;
   select jsonb_agg(c.owner_id order by c.owner_id) into winners from public.odyssey_user_challenges c join public.odyssey_lobby_members lm on lm.lobby_id=c.lobby_id and lm.owner_id=c.owner_id where c.lobby_id=l.id and lm.forfeited_at is null and c.unlinked_active is null and c.progress->>'finished'='true' and (c.progress->>'completedAt')::bigint=first_finish;
   l.config:=jsonb_set(l.config,'{bingoResult}',jsonb_build_object('completedAt',first_finish,'winners',winners));
  end if;
  update public.odyssey_lobbies set status='finished',ended_at=clock_timestamp(),config=l.config where id=l.id;
  update public.odyssey_user_challenges set active=false,revision=revision+1 where lobby_id=l.id;
 elsif p_action='finish' and l.status='finished' then null;
 else return jsonb_build_object('error','This action is not available in the current lobby state.','status',409);
 end if;
 return jsonb_build_object('id',l.id);
end $$;

create or replace function public.odyssey_lobby_list(p_owner uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) from (
 select l.id,l.status,l.created_at,l.started_at,l.config->>'name' as name,l.config->>'mode' as mode,coalesce(l.config->>'type','az') as type,
 (select count(*) from public.odyssey_lobby_members m where m.lobby_id=l.id) as players
 from public.odyssey_lobbies l join public.odyssey_lobby_members me on me.lobby_id=l.id and me.owner_id=p_owner
 where exists(select 1 from public.odyssey_profiles p where p.owner_id=p_owner)
 order by l.created_at desc limit 50)x;
$$;

revoke all on function public.odyssey_lobby_action(uuid,text,uuid,text,jsonb,boolean),public.odyssey_lobby_list(uuid) from public,anon,authenticated;
grant execute on function public.odyssey_lobby_action(uuid,text,uuid,text,jsonb,boolean),public.odyssey_lobby_list(uuid) to service_role;
commit;
