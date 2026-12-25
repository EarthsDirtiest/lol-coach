# Friends, Yuumi: Five Roles and Stories

## Deployment

1. Apply `supabase/friends.sql` once before releasing the corresponding Worker. This is additive and does not change existing account/challenge data. All three tables enable RLS and revoke direct browser access; only the Worker may invoke the two RPCs after authenticating the caller.
2. Run `npm run check` and `npm test`.
3. Deploy the Worker and static frontend together. The frontend shows the new features only when the authenticated Worker advertises `friends` and `specialChallenges` in `/api/config`.

## Friends

Friendships belong to the Rift Odyssea account, not its linked Riot ID. Share a friend code once, request and accept the friendship, then create a race or co-op lobby and invite accepted friends from the waiting room. The invitation recipient joins only when accepting; no password, email, PUUID or user UUID is exposed in social responses. Both must link a Riot account before sending a lobby invitation. Unlinking does not remove friendships but temporarily prevents multiplayer.

## Fixed challenges

- Yuumi: Five Roles is a solo or multiplayer race. Exactly one verified victory per role, in any order. Draft is the recommended default. No skips; winning twice in the same role does not advance another role.
- Stories are separate from regular challenges, solo, and unlock sequentially. Every chapter has a required champion and role, and uses one verified win. Both types reuse existing trusted match ingestion, synchronization, account scoping and retention behavior.

## Adding a story

Add a new unique ID and version to the `STORIES` catalog in `engine.js` with the title, description, ending, and chapters (title, champion's Data Dragon ID, role ID, narrative text). The Worker freezes the chapter objectives and introductory/ending text upon creation; active older runs remain unchanged. The frontend library automatically renders available stories. Narrative should be original and not presented as official Riot lore. No SQL change is needed when adding new stories.

For an end-to-end live test, use two signed-in players: share a friend code, accept the request, create a private lobby, accept an invitation, ready both players and start. Verify a legitimate correct-role match advances Yuumi or a story; duplicate/wrong-role/wrong-champion matches do not advance. These checks complement automated tests and rollback-only database verification.

## Live friends and multiplayer updates

Apply `supabase/social-live.sql` before deploying the Worker and frontend update. It adds an owner-only realtime invalidation table and a bounded exact-identifier lookup. Existing friend codes, friendships, invites and lobbies stay intact. The browser subscribes only to its own opaque revision; it still reads canonical social state from the authenticated Worker. A periodic fallback (5 seconds for open lobbies, 8 seconds for the Friends page, 20 seconds elsewhere for friends) and foreground catch-up cover disconnected sockets. Active lobby progress continues to be refreshed without extra Riot API calls.

Players can enter their friend's full Riot ID (`Name#TAG`, case-insensitive), exact verified registration email, or existing friend code. Both need an existing linked Riot profile. Partial or ambiguous searches are rejected; email addresses are never returned or displayed to other players. Identity lookups, including misses, are limited to 25 attempts per hour per requester, in addition to the existing friendship limits. No email invitations are sent to non-users.

Retest with two signed-in accounts: send and accept a request while both are on Friends; invite to a waiting co-op lobby, accept, ready, start, leave; verify the other browser updates without reloading. Repeat with the realtime socket disconnected and when returning from a background tab.

## Online lobby categories and cleanup

Apply `supabase/lobby-list.sql` after `supabase/social-live.sql` and before the matching Worker/frontend release. The Challenges page now has prominent Solo challenges and Online lobbies subcategories. The online list sorts active/waiting lobbies above past ones and labels a player's own forfeiture separately from a globally active lobby. Closed, completed or personally forfeited lobbies can be removed from **that player's list**; the service persists a private hide record and signals the player's other sessions. It does not remove membership, matches, scores or other players' lobby access. Attempts to hide an active/waiting lobby without forfeiting are rejected by the database. Test on two accounts and check that removing a closed/forfeited lobby never affects the other account.

### Player profiles

Open **Friends → View profile**, use **Find a player profile** with an exact Riot ID, or select **Profile** beside a lobby participant. The signed-in player's profile is accessible under **Profile → View my player profile**.

- Overview, challenge details, campaign completion, derived achievement milestones, recent completed objectives and visible friends.
- Existing verified compact challenge progress is projected by an authenticated database RPC; no Riot API requests, raw account identifiers or match records are shared. Co-op entries show only the player's personal run, not the combined team progress.
- Profile visibility defaults to Friends only; Public allows other signed-in players with linked Riot accounts, and Private allows only the owner. Every refresh rechecks privacy, friendship and Riot-account linking. Profiles refresh every ten seconds while open.
- Apply `supabase/player-profiles.sql` before publishing the frontend. The public RPC invokes an internal function in the non-exposed `odyssey_private` schema. The profile settings table and challenge data have no direct browser access.
