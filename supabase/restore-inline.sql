-- Optional rollback ONLY: first disable OPTIMIZATION_ENABLED and allow deployment
-- to complete; then restore the old inline match representation. Data stays in both tables.
begin;
update public.odyssey_user_challenges c
set challenge=c.challenge||jsonb_build_object('matches',
 coalesce(nullif(c.challenge->'matches','null'::jsonb),'{}'::jsonb)||
 coalesce((select jsonb_object_agg(m.match_id,m.summary) from public.odyssey_challenge_matches m where m.challenge_id=c.id),'{}'::jsonb)),
 progress=null,revision=c.revision+1;
commit;
