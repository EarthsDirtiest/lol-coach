-- Personal lobby list cleanup; never delete a membership, lobby, run or match history.
-- Apply after social-live.sql (the private owner-only realtime revisions).
begin;
create table if not exists public.odyssey_hidden_lobbies (
 lobby_id uuid not null,
 owner_id uuid not null,
 hidden_at timestamptz not null default now(),
 primary key(lobby_id,owner_id),
 foreign key(lobby_id,owner_id) references public.odyssey_lobby_members(lobby_id,owner_id) on delete cascade
);
alter table public.odyssey_hidden_lobbies enable row level security;
revoke all on public.odyssey_hidden_lobbies from public,anon,authenticated;
grant select,insert on public.odyssey_hidden_lobbies to service_role;

create or replace function public.odyssey_lobby_list(p_owner uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by (x.status in ('waiting','active') and not x.forfeited) desc,x.created_at desc),'[]'::jsonb) from (
 select l.id,l.status,l.created_at,l.started_at,l.config->>'name' as name,l.config->>'mode' as mode,coalesce(l.config->>'type','az') as type,
 (me.forfeited_at is not null) as forfeited,
 (select count(*) from public.odyssey_lobby_members m where m.lobby_id=l.id) as players
 from public.odyssey_lobbies l join public.odyssey_lobby_members me on me.lobby_id=l.id and me.owner_id=p_owner
 where exists(select 1 from public.odyssey_profiles p where p.owner_id=p_owner)
 and not exists(select 1 from public.odyssey_hidden_lobbies h where h.lobby_id=l.id and h.owner_id=p_owner)
 order by (l.status in ('waiting','active') and me.forfeited_at is null) desc,l.created_at desc limit 50)x;
$$;

create or replace function public.odyssey_hide_lobby(p_owner uuid,p_id uuid)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare lobby_status text; has_forfeited boolean;
begin
 if p_owner is null then return jsonb_build_object('error','Sign in first.','status',401);end if;
 -- Lock the membership and lobby like the existing lobby action. Only a member's
 -- own closed/completed lobby or forfeited participation can be hidden.
 select l.status,me.forfeited_at is not null into lobby_status,has_forfeited
 from public.odyssey_lobbies l join public.odyssey_lobby_members me on me.lobby_id=l.id
 where l.id=p_id and me.owner_id=p_owner
 and exists(select 1 from public.odyssey_profiles p where p.owner_id=p_owner)
 for update of l,me;
 if not found then return jsonb_build_object('error','Lobby not found.','status',404);end if;
 if lobby_status not in ('cancelled','finished') and not has_forfeited then
   return jsonb_build_object('error','Leave or forfeit this lobby before removing it from your list.','status',409);
 end if;
 insert into public.odyssey_hidden_lobbies(lobby_id,owner_id) values(p_id,p_owner)
 on conflict (lobby_id,owner_id) do nothing;
 if found then
   insert into public.odyssey_social_updates(owner_id,revision) values(p_owner,gen_random_uuid())
     on conflict(owner_id) do update set revision=excluded.revision;
 end if;
 return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.odyssey_lobby_list(uuid),public.odyssey_hide_lobby(uuid,uuid) from public,anon,authenticated;
grant execute on function public.odyssey_lobby_list(uuid),public.odyssey_hide_lobby(uuid,uuid) to service_role;
commit;
