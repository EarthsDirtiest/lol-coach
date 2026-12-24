-- Additive friends and direct lobby invitations. Existing challenge and account rows are untouched.
begin;
create table if not exists public.odyssey_friend_codes (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 code text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,24)),
 created_at timestamptz not null default now()
);
create table if not exists public.odyssey_friendships (
 id uuid primary key default gen_random_uuid(),
 requester uuid not null references auth.users(id) on delete cascade,
 recipient uuid not null references auth.users(id) on delete cascade,
 status text not null default 'pending' check(status in ('pending','accepted','declined','removed')),
 updated_at timestamptz not null default now(),
 check(requester<>recipient)
);
create unique index if not exists odyssey_friend_pair on public.odyssey_friendships(least(requester,recipient),greatest(requester,recipient));
create index if not exists odyssey_friend_requester_idx on public.odyssey_friendships(requester,status);
create index if not exists odyssey_friend_recipient_idx on public.odyssey_friendships(recipient,status);
create table if not exists public.odyssey_friend_invites (
 id uuid primary key default gen_random_uuid(),
 friendship_id uuid not null references public.odyssey_friendships(id) on delete cascade,
 lobby_id uuid not null references public.odyssey_lobbies(id) on delete cascade,
 sender uuid not null references auth.users(id) on delete cascade,
 recipient uuid not null references auth.users(id) on delete cascade,
 status text not null default 'pending' check(status in ('pending','joined','dismissed')),
 created_at timestamptz not null default now(),
 unique(lobby_id,recipient),
 check(sender<>recipient)
);
create index if not exists odyssey_friend_invites_recipient_idx on public.odyssey_friend_invites(recipient,status);
create index if not exists odyssey_friend_invites_sender_idx on public.odyssey_friend_invites(sender);
create index if not exists odyssey_friend_invites_friendship_idx on public.odyssey_friend_invites(friendship_id);
alter table public.odyssey_friend_codes enable row level security;
alter table public.odyssey_friendships enable row level security;
alter table public.odyssey_friend_invites enable row level security;
revoke all on public.odyssey_friend_codes,public.odyssey_friendships,public.odyssey_friend_invites from public,anon,authenticated;
grant select,insert,update,delete on public.odyssey_friend_codes,public.odyssey_friendships,public.odyssey_friend_invites to service_role;
-- Callable exclusively by the authenticated Worker via its server-side key.
create or replace function public.odyssey_friends_snapshot(p_owner uuid)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare own_code text;
begin
 if p_owner is null then return jsonb_build_object('error','Sign in first.','status',401);end if;
 if exists(select 1 from public.odyssey_profiles where owner_id=p_owner) then
  insert into public.odyssey_friend_codes(owner_id) values(p_owner) on conflict(owner_id) do nothing;
  select code into own_code from public.odyssey_friend_codes where owner_id=p_owner;
 end if;
 return jsonb_build_object('code',own_code,
 'friends',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'status',f.status,'incoming',f.recipient=p_owner,'name',p.account->>'gameName','tag',p.account->>'tagLine','linked',p.owner_id is not null) order by f.updated_at desc)
 from public.odyssey_friendships f left join public.odyssey_profiles p on p.owner_id=case when f.requester=p_owner then f.recipient else f.requester end
 where (f.requester=p_owner or f.recipient=p_owner) and f.status in ('pending','accepted')),'[]'::jsonb),
 'invites',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'name',p.account->>'gameName','tag',p.account->>'tagLine','lobbyName',l.config->>'name','lobbyMode',l.config->>'mode','lobbyType',coalesce(l.config->>'type','az')) order by i.created_at desc)
 from public.odyssey_friend_invites i join public.odyssey_lobbies l on l.id=i.lobby_id join public.odyssey_friendships f on f.id=i.friendship_id join public.odyssey_profiles p on p.owner_id=i.sender
 where i.recipient=p_owner and i.status='pending' and l.status='waiting' and f.status='accepted' and l.host_id=i.sender
 and not exists(select 1 from public.odyssey_lobby_members lm where lm.lobby_id=l.id and lm.owner_id=p_owner)
 and exists(select 1 from public.odyssey_profiles where owner_id=p_owner)),'[]'::jsonb));
end;
$$;
create or replace function public.odyssey_friend_action(p_owner uuid,p_action text,p_id uuid default null,p_code text default null,p_lobby uuid default null)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare other_id uuid; f public.odyssey_friendships%rowtype; i public.odyssey_friend_invites%rowtype; l public.odyssey_lobbies%rowtype; result jsonb;
begin
 if p_owner is null then return jsonb_build_object('error','Sign in first.','status',401);end if;
 if p_action='request' then
  if not exists(select 1 from public.odyssey_profiles where owner_id=p_owner) then return jsonb_build_object('error','Link a Riot account first.','status',409);end if;
  select c.owner_id into other_id from public.odyssey_friend_codes c join public.odyssey_profiles p on p.owner_id=c.owner_id where c.code=p_code;
  if other_id is null or other_id=p_owner then return jsonb_build_object('error','Use a valid friend code belonging to another linked player.','status',400);end if;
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
revoke all on function public.odyssey_friends_snapshot(uuid) from public,anon,authenticated;
revoke all on function public.odyssey_friend_action(uuid,text,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.odyssey_friends_snapshot(uuid) to service_role;
grant execute on function public.odyssey_friend_action(uuid,text,uuid,text,uuid) to service_role;
commit;
