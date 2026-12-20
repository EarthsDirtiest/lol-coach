-- OPTIONAL: run ONLY as the database owner after registering your own account.
-- Replace the placeholder UUID with your own verified Auth > Users user ID.
-- This copies legacy data without deleting or exposing the original table.
begin;
insert into public.odyssey_user_challenges
  (id,owner_id,challenge,revision,active,cursor,scan,next_sync,sync_error,created_at)
select id,'REPLACE_WITH_YOUR_AUTH_USER_UUID'::uuid,challenge,revision,active,cursor,scan,next_sync,sync_error,created_at
from public.odyssey_challenges
on conflict (id) do nothing;
commit;
