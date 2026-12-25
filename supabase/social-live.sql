-- Additive, service-authoritative friend lookup and private realtime invalidation.
begin;
create table if not exists public.odyssey_friend_lookup_limits (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 window_start timestamptz not null,
 attempts integer not null check(attempts between 1 and 26)
);
alter table public.odyssey_friend_lookup_limits enable row level security;
revoke all on public.odyssey_friend_lookup_limits from public,anon,authenticated;
grant select,insert,update on public.odyssey_friend_lookup_limits to service_role;
create index if not exists odyssey_profiles_riot_id_lookup on public.odyssey_profiles
 (lower(account->>'gameName'),lower(account->>'tagLine'));

-- A notification contains only the recipient's own UUID and an opaque revision.
-- The browser still fetches canonical, authorized snapshots from the Worker.
create table if not exists public.odyssey_social_updates (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 revision uuid not null default gen_random_uuid()
);
alter table public.odyssey_social_updates enable row level security;
revoke all on public.odyssey_social_updates from public,anon,authenticated;
grant select on public.odyssey_social_updates to authenticated;
grant select,insert,update on public.odyssey_social_updates to service_role;
drop policy if exists odyssey_social_updates_own on public.odyssey_social_updates;
create policy odyssey_social_updates_own on public.odyssey_social_updates for select to authenticated
 using (owner_id=(select auth.uid()));
do $$ begin
 if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='odyssey_social_updates') then
   alter publication supabase_realtime add table public.odyssey_social_updates;
 end if;
end $$;

-- Existing writes run as service_role (or database owner for server admin migrations).
-- This function never grants access to the private friendship or lobby tables.
create or replace function public.odyssey_emit_social_update()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare a uuid[]:='{}'; lid uuid; member_id uuid;
begin
 if tg_table_name='odyssey_friendships' then
  if tg_op<>'INSERT' then a:=a||array[old.requester,old.recipient];end if;
  if tg_op<>'DELETE' then a:=a||array[new.requester,new.recipient];end if;
 elsif tg_table_name='odyssey_friend_invites' then
  if tg_op<>'INSERT' then a:=a||array[old.sender,old.recipient];end if;
  if tg_op<>'DELETE' then a:=a||array[new.sender,new.recipient];end if;
 elsif tg_table_name='odyssey_lobby_members' then
  if tg_op='DELETE' then lid:=old.lobby_id;member_id:=old.owner_id;
  else lid:=new.lobby_id;member_id:=new.owner_id;end if;
  a:=array[member_id]||array(select owner_id from public.odyssey_lobby_members where lobby_id=lid);
 elsif tg_table_name='odyssey_lobbies' then
  lid:=new.id;
  a:=array[new.host_id,old.host_id]||array(select owner_id from public.odyssey_lobby_members where lobby_id=lid)
     ||array(select recipient from public.odyssey_friend_invites where lobby_id=lid and status='pending');
 end if;
 -- Filter deleted accounts during FK cascades and lock recipients in consistent order.
 insert into public.odyssey_social_updates(owner_id,revision)
 select r.owner_id,gen_random_uuid() from public.odyssey_registrations r
 where r.owner_id=any(a) order by r.owner_id
 on conflict(owner_id) do update set revision=excluded.revision;
 return null;
end $$;
revoke all on function public.odyssey_emit_social_update() from public,anon,authenticated;
grant execute on function public.odyssey_emit_social_update() to service_role;
drop trigger if exists odyssey_social_friendship on public.odyssey_friendships;
create trigger odyssey_social_friendship after insert or update or delete on public.odyssey_friendships
 for each row execute function public.odyssey_emit_social_update();
drop trigger if exists odyssey_social_invite on public.odyssey_friend_invites;
create trigger odyssey_social_invite after insert or update or delete on public.odyssey_friend_invites
 for each row execute function public.odyssey_emit_social_update();
drop trigger if exists odyssey_social_member on public.odyssey_lobby_members;
create trigger odyssey_social_member after insert or update or delete on public.odyssey_lobby_members
 for each row execute function public.odyssey_emit_social_update();
drop trigger if exists odyssey_social_lobby on public.odyssey_lobbies;
create trigger odyssey_social_lobby after update on public.odyssey_lobbies
 for each row when (old is distinct from new) execute function public.odyssey_emit_social_update();

create or replace function public.odyssey_friend_action(p_owner uuid,p_action text,p_id uuid default null,p_code text default null,p_lobby uuid default null)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare other_id uuid; f public.odyssey_friendships%rowtype; i public.odyssey_friend_invites%rowtype; l public.odyssey_lobbies%rowtype; result jsonb; lookup_count integer; lookup_kind text; lookup_value text;
begin
 if p_owner is null then return jsonb_build_object('error','Sign in first.','status',401);end if;
 if p_action='request' then
  if not exists(select 1 from public.odyssey_profiles where owner_id=p_owner) then return jsonb_build_object('error','Link a Riot account first.','status',409);end if;
  if p_code like 'riot:%' or p_code like 'email:%' then
   -- Rate-limit all identity lookups, including misses, without storing the searched identifier.
   insert into public.odyssey_friend_lookup_limits(owner_id,window_start,attempts) values(p_owner,now(),1)
   on conflict(owner_id) do update set
     attempts=case when odyssey_friend_lookup_limits.window_start<=now()-interval '1 hour' then 1 else least(odyssey_friend_lookup_limits.attempts+1,26) end,
     window_start=case when odyssey_friend_lookup_limits.window_start<=now()-interval '1 hour' then now() else odyssey_friend_lookup_limits.window_start end
   returning attempts into lookup_count;
   if lookup_count>25 then return jsonb_build_object('error','Too many recent friend searches. Try again later.','status',429);end if;
   lookup_kind:=split_part(p_code,':',1); lookup_value:=substr(p_code,length(lookup_kind)+2);
   if lookup_kind='riot' and length(lookup_value)<=64 then
    select count(*),min(p.owner_id::text)::uuid into lookup_count,other_id from public.odyssey_profiles p
    where lower(p.account->>'gameName')=lower(btrim(split_part(lookup_value,'#',1)))
      and lower(p.account->>'tagLine')=lower(btrim(split_part(lookup_value,'#',2)));
   elsif lookup_kind='email' and length(lookup_value)<=254 then
    select count(*),min(p.owner_id::text)::uuid into lookup_count,other_id from public.odyssey_profiles p
    join public.odyssey_registrations r on r.owner_id=p.owner_id and r.email_confirmed_at is not null
    where lower(r.email)=lower(lookup_value);
   else lookup_count:=0;
   end if;
   if lookup_count<>1 then return jsonb_build_object('error','No unique linked player found. Check the Riot ID or email, or use their friend code.','status',400);end if;
  else
   select c.owner_id into other_id from public.odyssey_friend_codes c join public.odyssey_profiles p on p.owner_id=c.owner_id where c.code=p_code;
  end if;
  if other_id is null or other_id=p_owner then return jsonb_build_object('error','Enter the Riot ID, email or friend code of another linked player.','status',400);end if;
  -- Stable per-pair locks and per-owner request throttling.
  perform pg_advisory_xact_lock(hashtextextended('odyssey-friend-request:'||least(p_owner,other_id)::text,0));
  perform pg_advisory_xact_lock(hashtextextended('odyssey-friend-request:'||greatest(p_owner,other_id)::text,0));
  if (select count(*) from public.odyssey_friendships where (requester=p_owner or recipient=p_owner) and status in ('pending','accepted'))>=100 or
     (select count(*) from public.odyssey_friendships where (requester=other_id or recipient=other_id) and status in ('pending','accepted'))>=100 then
    return jsonb_build_object('error','Friend or request limit reached.','status',409);
  end if;
  if (select count(*) from public.odyssey_friendships where requester=p_owner and updated_at>now()-interval '1 hour')>=25 then return jsonb_build_object('error','Too many recent friend requests. Try again later.','status',429);end if;
  select * into f from public.odyssey_friendships where least(requester,recipient)=least(p_owner,other_id) and greatest(requester,recipient)=greatest(p_owner,other_id) for update;
  if found then
   if f.status in ('pending','accepted') then return jsonb_build_object('error','You are already friends or have a pending request.','status',409);end if;
   if f.updated_at>now()-interval '1 day' then return jsonb_build_object('error','Please wait before sending another request.','status',409);end if;
   update public.odyssey_friendships set requester=p_owner,recipient=other_id,status='pending',updated_at=now() where id=f.id;
  else insert into public.odyssey_friendships(requester,recipient) values(p_owner,other_id);
  end if;
  return jsonb_build_object('ok',true);
 end if;
 if p_action in ('join','dismiss') then
  select * into i from public.odyssey_friend_invites where id=p_id and recipient=p_owner for update;
  if not found or i.status<>'pending' then return jsonb_build_object('error','Invitation not found.','status',404);end if;
  if p_action='dismiss' then update public.odyssey_friend_invites set status='dismissed' where id=i.id;return jsonb_build_object('ok',true);end if;
  select * into f from public.odyssey_friendships where id=i.friendship_id;
  if not found or f.status<>'accepted' or not ((f.requester=i.sender and f.recipient=p_owner) or (f.recipient=i.sender and f.requester=p_owner)) then return jsonb_build_object('error','This invitation is no longer available.','status',409);end if;
  select * into l from public.odyssey_lobbies where id=i.lobby_id and host_id=i.sender and status='waiting';
  if not found or not exists(select 1 from public.odyssey_profiles where owner_id=i.sender) then return jsonb_build_object('error','This lobby is no longer available.','status',409);end if;
  result:=public.odyssey_lobby_action(p_owner,'join',null,l.code,null,null);
  if result?'error' then return result;end if;
  update public.odyssey_friend_invites set status='joined' where id=i.id;
  return result;
 end if;
 select * into f from public.odyssey_friendships where id=p_id and (requester=p_owner or recipient=p_owner) for update;
 if not found then return jsonb_build_object('error','Friendship not found.','status',404);end if;
 if p_action='accept' or p_action='decline' then
  if f.recipient<>p_owner or f.status<>'pending' then return jsonb_build_object('error','Only the recipient can respond to a pending request.','status',403);end if;
  update public.odyssey_friendships set status=case when p_action='accept' then 'accepted' else 'declined' end,updated_at=now() where id=f.id;
 elsif p_action='remove' then
  if f.status='pending' and f.requester<>p_owner then return jsonb_build_object('error','Decline this incoming request instead.','status',409);end if;
  if f.status not in ('accepted','pending') then return jsonb_build_object('error','Friendship not found.','status',404);end if;
  update public.odyssey_friendships set status='removed',updated_at=now() where id=f.id;
  update public.odyssey_friend_invites set status='dismissed' where friendship_id=f.id and status='pending';
 elsif p_action='invite' then
  if f.status<>'accepted' then return jsonb_build_object('error','Accept the friend request first.','status',409);end if;
  other_id:=case when f.requester=p_owner then f.recipient else f.requester end;
  if (select count(*) from public.odyssey_profiles where owner_id in (p_owner,other_id))<>2 then return jsonb_build_object('error','Both friends must have a linked Riot account.','status',409);end if;
  select * into l from public.odyssey_lobbies where id=p_lobby and host_id=p_owner and status='waiting' for update;
  if not found or not exists(select 1 from public.odyssey_lobby_members m join public.odyssey_profiles p on p.owner_id=m.owner_id where m.lobby_id=l.id and m.owner_id=p_owner and m.account->>'puuid'=p.account->>'puuid') then return jsonb_build_object('error','Only the host can invite friends to a waiting lobby.','status',403);end if;
  if exists(select 1 from public.odyssey_lobby_members where lobby_id=l.id and owner_id=other_id) then return jsonb_build_object('error','Your friend is already in this lobby.','status',409);end if;
  if (select count(*) from public.odyssey_lobby_members where lobby_id=l.id)>=8 then return jsonb_build_object('error','This lobby is full.','status',409);end if;
  insert into public.odyssey_friend_invites(friendship_id,lobby_id,sender,recipient) values(f.id,l.id,p_owner,other_id) on conflict(lobby_id,recipient) do nothing;
  if not found then return jsonb_build_object('error','This friend already received an invitation to this lobby.','status',409);end if;
 else return jsonb_build_object('error','Unknown friends action.','status',400);
 end if;
 return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.odyssey_friend_action(uuid,text,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.odyssey_friend_action(uuid,text,uuid,text,uuid) to service_role;
commit;
