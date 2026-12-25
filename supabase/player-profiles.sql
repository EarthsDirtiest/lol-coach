-- Player profiles: explicitly projected, read-only progress, never raw accounts or matches.
-- Keep privileged implementation outside the exposed API schema.
begin;
create schema if not exists odyssey_private;
revoke all on schema odyssey_private from public,anon,authenticated;
grant usage on schema odyssey_private to authenticated;

create table if not exists public.odyssey_profile_visibility (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 visibility text not null default 'friends' check (visibility in ('public','friends','private'))
);
alter table public.odyssey_profile_visibility enable row level security;
revoke all on public.odyssey_profile_visibility from public,anon,authenticated;
grant select,insert,update on public.odyssey_profile_visibility to service_role;

create or replace function odyssey_private.player_profile(p_riot_id text,p_visibility text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 viewer uuid := auth.uid();
 target uuid;
 target_account jsonb;
 access_mode text;
 is_friend boolean;
 runs jsonb;
 friend_list jsonb;
 prefs jsonb;
 member_since timestamptz;
begin
 -- Require a real, email-confirmed account. Looking up other players also
 -- requires a linked Riot account, which can only be created via the Worker.
 if viewer is null or not exists(select 1 from auth.users u where u.id=viewer and u.email_confirmed_at is not null) then
  return jsonb_build_object('error','Sign in and confirm your email first.');
 end if;
 if p_visibility is not null then
  if p_riot_id is not null or p_visibility not in ('public','friends','private') then
   return jsonb_build_object('error','Invalid visibility setting.');
  end if;
  insert into public.odyssey_profile_visibility(owner_id,visibility) values(viewer,p_visibility)
  on conflict(owner_id) do update set visibility=excluded.visibility;
 end if;
 if p_riot_id is null then target:=viewer;
 else
  if length(p_riot_id)>64 or p_riot_id !~ '^[^#]+#[^#]+$' or not exists(select 1 from public.odyssey_profiles where owner_id=viewer) then
   return jsonb_build_object('error','Link your Riot account and enter a full Riot ID.');
  end if;
  select case when count(*)=1 then min(owner_id::text)::uuid end into target
    from public.odyssey_profiles where lower(btrim(account->>'gameName'))=lower(btrim(split_part(p_riot_id,'#',1)))
    and lower(btrim(account->>'tagLine'))=lower(btrim(split_part(p_riot_id,'#',2)));
 end if;
 select account into target_account from public.odyssey_profiles where owner_id=target;
 select coalesce((select visibility from public.odyssey_profile_visibility where owner_id=target),'friends') into access_mode;
 select exists(select 1 from public.odyssey_friendships
   where status='accepted' and least(requester,recipient)=least(viewer,target)
     and greatest(requester,recipient)=greatest(viewer,target)) into is_friend;
 -- Indistinguishable private/unknown response to non-friends.
 if target is null or (target<>viewer and (target_account is null or (access_mode<>'public' and not (access_mode='friends' and is_friend)))) then
  return jsonb_build_object('error','Profile unavailable. It may be private or limited to friends.');
 end if;
 select preferences into prefs from public.odyssey_preferences where owner_id=target;
 select created_at into member_since from auth.users where id=target;

 -- Only currently linked-account runs; no archived unlinked account data.
 -- The optimized sync engine already maintains verified compact progress.
 select coalesce(jsonb_agg(x.payload order by x.created_at desc),'[]'::jsonb) into runs from (
  select c.created_at, jsonb_build_object(
   'id',c.id,'name',c.challenge->>'name','type',coalesce(c.challenge->>'type','az'),
   'status',coalesce(c.challenge->>'status','active'),'startedAt',c.challenge->'startedAt',
   'rules',jsonb_build_object('mode',c.challenge#>'{rules,mode}','roles',c.challenge#>'{rules,roles}',
    'condition',c.challenge#>'{rules,condition}','target',c.challenge#>'{rules,target}'),
   'bingo',case when c.challenge->>'type'='bingo' then jsonb_build_object('size',c.challenge#>'{bingo,size}','pattern',c.challenge#>'{bingo,pattern}') end,
   'onlineMode',l.config->>'mode','onlineStatus',case when m.forfeited_at is not null then 'forfeited' else l.status end,
   'total',jsonb_array_length(c.challenge->'roster'),'patch',c.challenge->>'patch',
   'progress',case when c.progress is null then null else jsonb_build_object(
    'completed',c.progress->'completed','skipped',c.progress->'skipped','finished',c.progress->'finished',
    'wins',c.progress->'wins','losses',c.progress->'losses','attempts',c.progress->'attempts',
    'completedAt',coalesce(nullif(c.progress->'completedAt','null'::jsonb), case when c.progress->>'finished'='true' then to_jsonb((select max(greatest((s->>'completedAt')::bigint,(s->>'skippedAt')::bigint)) from jsonb_array_elements(coalesce(c.progress->'slots','[]'::jsonb)) s)) end),'toBingo',c.progress->'toBingo','lineCount',c.progress->'lineCount',
    'current',case when c.challenge->>'type' is distinct from 'story' then c.progress#>'{current,name}' end,
    'slots',case when c.challenge->>'type'='story' then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id',s.value->'id','name',s.value->'name','role',s.value->'role',
        'completedAt',s.value->'completedAt','skippedAt',s.value->'skippedAt','wins',s.value->'wins','attempts',s.value->'attempts','joker',s.value->'joker') order by s.ordinality)
      from jsonb_array_elements(coalesce(c.progress->'slots','[]'::jsonb)) with ordinality s(value,ordinality)
    ),'[]'::jsonb) end
   ) end
  ) payload
  from public.odyssey_user_challenges c
  left join public.odyssey_lobbies l on l.id=c.lobby_id
  left join public.odyssey_lobby_members m on m.lobby_id=c.lobby_id and m.owner_id=c.owner_id
  where c.owner_id=target and target_account is not null and c.unlinked_active is null
    and c.challenge#>>'{account,puuid}'=target_account->>'puuid'
  order by c.created_at desc limit 100
 ) x;

 -- Reveal only friends whose own visibility allows this viewer access.
 select coalesce(jsonb_agg(jsonb_build_object('name',p.account->>'gameName','tag',p.account->>'tagLine') order by p.account->>'gameName'),'[]'::jsonb) into friend_list
 from public.odyssey_friendships f
 join public.odyssey_profiles p on p.owner_id=case when f.requester=target then f.recipient else f.requester end
 left join public.odyssey_profile_visibility v on v.owner_id=p.owner_id
 where f.status='accepted' and (f.requester=target or f.recipient=target)
 and (viewer=target or viewer=p.owner_id or v.visibility='public' or (coalesce(v.visibility,'friends')='friends' and exists(
    select 1 from public.odyssey_friendships vf where vf.status='accepted' and least(vf.requester,vf.recipient)=least(viewer,p.owner_id) and greatest(vf.requester,vf.recipient)=greatest(viewer,p.owner_id)
 )));
 return jsonb_build_object('self',target=viewer,'friend',is_friend,'linked',target_account is not null,
  'name',target_account->>'gameName','tag',target_account->>'tagLine','visibility',case when target=viewer then access_mode end,
  'role',prefs->>'role','mode',prefs->>'mode','memberSince',member_since,
  'challenges',runs,'friends',friend_list);
end $$;
revoke all on function odyssey_private.player_profile(text,text) from public,anon,authenticated;
grant execute on function odyssey_private.player_profile(text,text) to authenticated;
-- Thin invoker wrapper with no caller-supplied owner ID. The private function
-- checks auth.uid() and visibility on every request.
create or replace function public.odyssey_player_profile(p_riot_id text default null,p_visibility text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select odyssey_private.player_profile(p_riot_id,p_visibility);
$$;
revoke all on function public.odyssey_player_profile(text,text) from public,anon,authenticated;
grant execute on function public.odyssey_player_profile(text,text) to authenticated;
commit;
