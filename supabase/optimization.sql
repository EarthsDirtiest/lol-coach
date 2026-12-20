-- Run after multiuser.sql, before setting OPTIMIZATION_ENABLED=true.
-- Additive, transactional; no challenge history is deleted by this migration.
begin;
alter table public.odyssey_user_challenges add column if not exists progress jsonb;
alter table public.odyssey_user_challenges add column if not exists idle_checks integer not null default 0;
alter table public.odyssey_user_challenges add column if not exists last_attempt timestamptz;
create table if not exists public.odyssey_challenge_matches (
 challenge_id uuid not null references public.odyssey_user_challenges(id) on delete cascade,
 match_id text not null,
 summary jsonb not null,
 primary key(challenge_id,match_id)
);
insert into public.odyssey_challenge_matches(challenge_id,match_id,summary)
select c.id,m.key,m.value from public.odyssey_user_challenges c
cross join lateral jsonb_each(coalesce(nullif(c.challenge->'matches','null'::jsonb),'{}'::jsonb)) m
on conflict do nothing;
create table if not exists public.odyssey_match_cache (
 region text not null, match_id text not null,
 participants jsonb, expires_at timestamptz not null default now(), lease_until timestamptz not null default now(),
 lease_token uuid, primary key(region,match_id)
);
create index if not exists odyssey_cache_expiry on public.odyssey_match_cache(expires_at);
create table if not exists public.odyssey_riot_budget (
 region text primary key, recent timestamptz[] not null default '{}', blocked_until timestamptz not null default '-infinity'
);
create table if not exists public.odyssey_api_daily (
 day date not null, region text not null,
 requests integer not null default 0, denied integer not null default 0,
 upstream_429 integer not null default 0, cache_hits integer not null default 0,
 primary key(day,region)
);
alter table public.odyssey_challenge_matches enable row level security;
alter table public.odyssey_match_cache enable row level security;
alter table public.odyssey_riot_budget enable row level security;
alter table public.odyssey_api_daily enable row level security;
revoke all on public.odyssey_challenge_matches, public.odyssey_match_cache, public.odyssey_riot_budget, public.odyssey_api_daily from public,anon,authenticated;
grant select,insert,update,delete on public.odyssey_challenge_matches, public.odyssey_match_cache, public.odyssey_riot_budget, public.odyssey_api_daily to service_role;

-- Serialized rolling windows per region. 90/120s and 18/s reserve headroom below personal key limits.
create or replace function public.odyssey_riot_permit(p_region text)
returns jsonb language plpgsql set search_path=public,pg_temp as $$
declare t timestamptz; r public.odyssey_riot_budget%rowtype; retry integer:=0; short_count integer;
begin
 if p_region not in ('europe','americas','asia','sea') then raise exception 'invalid region'; end if;
 insert into public.odyssey_riot_budget(region) values(p_region) on conflict do nothing;
 select * into r from public.odyssey_riot_budget where region=p_region for update;
 t:=clock_timestamp();
 select coalesce(array_agg(x order by x),'{}'::timestamptz[]) into r.recent from unnest(r.recent) x where x>t-interval '120 seconds';
 if r.blocked_until>t then retry:=greatest(1,ceil(extract(epoch from r.blocked_until-t))::integer);
 elsif cardinality(r.recent)>=90 then retry:=greatest(1,ceil(extract(epoch from r.recent[1]+interval '120 seconds'-t))::integer);
 else
  select count(*) into short_count from unnest(r.recent) x where x>t-interval '1 second';
  if short_count>=18 then retry:=1; end if;
 end if;
 if retry=0 then r.recent:=array_append(r.recent,t);end if;
 update public.odyssey_riot_budget set recent=r.recent where region=p_region;
 insert into public.odyssey_api_daily(day,region,requests,denied)
 values((t at time zone 'UTC')::date,p_region,case when retry=0 then 1 else 0 end,case when retry>0 then 1 else 0 end)
 on conflict(day,region) do update set requests=odyssey_api_daily.requests+excluded.requests,denied=odyssey_api_daily.denied+excluded.denied;
 return jsonb_build_object('allowed',retry=0,'retry',retry);
end $$;
create or replace function public.odyssey_riot_block(p_region text,p_seconds integer)
returns void language plpgsql set search_path=public,pg_temp as $$
begin
 insert into public.odyssey_riot_budget(region,blocked_until) values(p_region,clock_timestamp()+make_interval(secs=>greatest(1,p_seconds)))
 on conflict(region) do update set blocked_until=greatest(odyssey_riot_budget.blocked_until,excluded.blocked_until);
 insert into public.odyssey_api_daily(day,region,upstream_429) values((now() at time zone 'UTC')::date,p_region,1)
 on conflict(day,region) do update set upstream_429=odyssey_api_daily.upstream_429+1;
end $$;

-- A lease prevents concurrent Workers from downloading the same match twice.
create or replace function public.odyssey_cache_claim(p_region text,p_match text,p_token uuid)
returns jsonb language plpgsql set search_path=public,pg_temp as $$
declare r public.odyssey_match_cache%rowtype; t timestamptz;
begin
 insert into public.odyssey_match_cache(region,match_id) values(p_region,p_match) on conflict do nothing;
 select * into r from public.odyssey_match_cache where region=p_region and match_id=p_match for update;
 t:=clock_timestamp();
 if r.participants is not null and r.expires_at>t then
  insert into public.odyssey_api_daily(day,region,cache_hits) values((t at time zone 'UTC')::date,p_region,1)
  on conflict(day,region) do update set cache_hits=odyssey_api_daily.cache_hits+1;
  return jsonb_build_object('status','hit','participants',r.participants);
 end if;
 if r.lease_until>t then return jsonb_build_object('status','busy');end if;
 update public.odyssey_match_cache set lease_until=t+interval '60 seconds',lease_token=p_token where region=p_region and match_id=p_match;
 return jsonb_build_object('status','claimed');
end $$;
create or replace function public.odyssey_cache_finish(p_region text,p_match text,p_token uuid,p_participants jsonb)
returns boolean language plpgsql set search_path=public,pg_temp as $$
begin
 update public.odyssey_match_cache set participants=p_participants,expires_at=clock_timestamp()+interval '30 days',lease_until=clock_timestamp(),lease_token=null
 where region=p_region and match_id=p_match and lease_token=p_token;
 return found;
end $$;
create or replace function public.odyssey_cache_release(p_region text,p_match text,p_token uuid)
returns void language sql set search_path=public,pg_temp as $$
 update public.odyssey_match_cache set lease_until=clock_timestamp(),lease_token=null where region=p_region and match_id=p_match and lease_token=p_token;
$$;

-- Reconstruct the full internal history only for synchronization. Legacy inline matches
-- are merged too, so games recorded after running the migration are not lost.
create or replace function public.odyssey_hydrate_challenge(p_id uuid,p_owner uuid)
returns jsonb language sql stable set search_path=public,pg_temp as $$
 select to_jsonb(c)||jsonb_build_object('challenge',c.challenge||jsonb_build_object('matches',
 coalesce(nullif(c.challenge->'matches','null'::jsonb),'{}'::jsonb)||
 coalesce((select jsonb_object_agg(m.match_id,m.summary) from public.odyssey_challenge_matches m where m.challenge_id=c.id),'{}'::jsonb)))
 from public.odyssey_user_challenges c where c.id=p_id and (p_owner is null or c.owner_id=p_owner);
$$;
-- Return compact challenge cards; only the currently open challenge includes detailed progress.
create or replace function public.odyssey_list_challenges(p_owner uuid,p_detail uuid)
returns jsonb language sql stable set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(case when c.id=p_detail or c.progress is null then to_jsonb(c)
 else to_jsonb(c)||jsonb_build_object(
 'challenge',(c.challenge-'roster'-'matches')||jsonb_build_object('rosterCount',jsonb_array_length(c.challenge->'roster')),
 'progress',c.progress-'slots'-'activity')
 end order by c.created_at desc),'[]'::jsonb)
 from (select * from public.odyssey_user_challenges where owner_id=p_owner order by created_at desc limit 100)c;
$$;
-- Commit new matches and materialized progress atomically under the same revision check.
create or replace function public.odyssey_commit_challenge(p_id uuid,p_owner uuid,p_revision integer,p_changes jsonb,p_new_matches jsonb,p_progress jsonb)
returns jsonb language plpgsql set search_path=public,pg_temp as $$
declare r public.odyssey_user_challenges%rowtype;
begin
 select * into r from public.odyssey_user_challenges c where c.id=p_id and (p_owner is null or c.owner_id=p_owner) and c.revision=p_revision for update;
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
create or replace function public.odyssey_prune_optimization()
returns void language plpgsql set search_path=public,pg_temp as $$
begin
 delete from public.odyssey_match_cache where expires_at<now() and lease_until<now();
 delete from public.odyssey_api_daily where day<(now() at time zone 'UTC')::date-30;
end $$;

-- Admin-only aggregate metrics; no email addresses or other user account details.
create or replace function public.odyssey_admin_stats()
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object(
 'users',(select count(*) from auth.users),
 'profiles',(select count(*) from public.odyssey_profiles),
 'challenges',(select count(*) from public.odyssey_user_challenges),
 'active',(select count(*) from public.odyssey_user_challenges where active),
 'due',(select count(*) from public.odyssey_user_challenges where active and next_sync<=now()),
 'matches',(select count(*) from public.odyssey_challenge_matches),
 'cached',(select count(*) from public.odyssey_match_cache where participants is not null and expires_at>now()),
 'errors',(select count(*) from public.odyssey_user_challenges where sync_error is not null),
 'recent_errors',coalesce((select jsonb_agg(to_jsonb(e)) from (select id,sync_error,last_attempt,next_sync from public.odyssey_user_challenges where sync_error is not null order by last_attempt desc nulls last limit 20)e),'[]'::jsonb),
 'daily',coalesce((select jsonb_agg(to_jsonb(d) order by d.day,d.region) from public.odyssey_api_daily d where day>=(now() at time zone 'UTC')::date-6),'[]'::jsonb),
 'regions',coalesce((select jsonb_agg(jsonb_build_object('region',region,'requests_2m',(select count(*) from unnest(b.recent) x where x>now()-interval '120 seconds'),'blocked_until',case when blocked_until>now() then blocked_until else null end)) from public.odyssey_riot_budget b),'[]'::jsonb));
$$;
revoke all on function public.odyssey_riot_permit(text),public.odyssey_riot_block(text,integer),public.odyssey_cache_claim(text,text,uuid),public.odyssey_cache_finish(text,text,uuid,jsonb),public.odyssey_cache_release(text,text,uuid),public.odyssey_hydrate_challenge(uuid,uuid),public.odyssey_list_challenges(uuid,uuid),public.odyssey_commit_challenge(uuid,uuid,integer,jsonb,jsonb,jsonb),public.odyssey_prune_optimization(),public.odyssey_admin_stats() from public,anon,authenticated;
grant execute on function public.odyssey_riot_permit(text),public.odyssey_riot_block(text,integer),public.odyssey_cache_claim(text,text,uuid),public.odyssey_cache_finish(text,text,uuid,jsonb),public.odyssey_cache_release(text,text,uuid),public.odyssey_hydrate_challenge(uuid,uuid),public.odyssey_list_challenges(uuid,uuid),public.odyssey_commit_challenge(uuid,uuid,integer,jsonb,jsonb,jsonb),public.odyssey_prune_optimization(),public.odyssey_admin_stats() to service_role;
commit;
