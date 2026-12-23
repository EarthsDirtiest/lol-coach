# Rift Odyssey

Solo League of Legends A–Z challenge tracker. The original coaching project is preserved as archive/riftcoach.

## Recommended: deploy your private cloud backend

The existing static interface can stay on GitHub Pages. The Cloudflare Worker reads Riot data and validates challenge rules; Supabase stores canonical challenge configuration and match history. A scheduled Worker checks one due challenge every five minutes (more active challenges or a large catch-up may take longer). The browser refreshes cloud progress every minute while visible; manual sync respects the server cooldown.

This is a **single-owner installation**, not public multi-user authentication. Every holder of the personal access token can see, create, sync and delete all challenges. Riot ID lookup reads public account data and does not prove account ownership. Do not share the token or advertise a personal/development key as a public service. Before opening the service to other users, add proper per-user authentication, authorization, quotas and obtain Riot production approval.

### 1. Riot Developer Portal

Visit https://developer.riotgames.com/ and obtain a key approved for this product. A development key works for private testing and normally expires after 24 hours. Never place the key in frontend code, GitHub, a screenshot or a chat message. If a previously approved product is being repurposed, contact Riot rather than assuming approval transfers.

### 2. Supabase

1. Create a project at https://supabase.com/dashboard (choose a region near you).
2. Open **SQL Editor**, paste the contents of `supabase/schema.sql`, and run it.
3. In project settings, copy the project URL (https://PROJECT.supabase.co) and a server-only **secret key** (sb_secret_…). The legacy service-role JWT is also supported. Do not use the publishable / anon key.
4. The table uses RLS and revokes direct client permissions; only the Worker uses the elevated key. Keep the Supabase secret private.

### 3. Cloudflare Worker

Install Node.js 22+ and clone this repository. Open a terminal in its root. Create a Cloudflare account at https://dash.cloudflare.com/ and run:

```sh
npx wrangler login
npx wrangler deploy
npx wrangler secret put RIOT_API_KEY
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SECRET_KEY
npx wrangler secret put API_ACCESS_TOKEN
```

Paste each real value only when Wrangler prompts. Generate a separate strong random personal access token (at least 32 characters); for example, run `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` locally. Keep a private copy. Initially the Worker rejects requests until the access token is configured. Do not put secret values in `wrangler.toml`, which is public. Re-run the Riot secret command whenever a development key expires.

The default allowed frontend origin in `wrangler.toml` is `https://earthsdirtiest.github.io` (no path). Change it before deploying if you use a custom domain or local frontend. Deploy again when changing configuration; never change the origin to a wildcard. The cron trigger is configured automatically by deployment. Verify it in the Worker dashboard under triggers.

### 4. Connect your web app

1. If needed, enable GitHub Pages from main / root. Open https://earthsdirtiest.github.io/lol-coach/.
2. Open **Settings**. Enter the deployed Worker origin (https://lol-coach.YOUR-SUBDOMAIN.workers.dev), enter your own personal backend access token, and tick **Use Cloudflare / Supabase cloud progress**. Save.
3. Connect your Riot ID (GameName#TAG), choose your match region, and start an A–Z challenge.
4. Play a match, wait for Riot to publish it, then use Sync matches or wait for the cron. Check that the dashboard progress and match activity reflect the result. Reopen the site in another browser and enter the same backend URL and token to retrieve your cloud challenges.

Existing browser-only challenges remain separate and are not uploaded or accepted as trusted match history. Untick the cloud option to return to local mode and reconfigure the local backend URL. Cloud settings and Riot ID are stored in the browser; the personal access token remains in session storage only. Closing the browser may require re-entering the token; the Worker keeps syncing independently.

### Troubleshooting

- 401: enter your own personal backend access token in Settings, not the Riot key.
- 403 / CORS: verify your exact frontend origin in wrangler.toml and redeploy.
- Riot key rejected: update the RIOT_API_KEY secret; verify the product and key status.
- Database unavailable: verify Supabase URL, secret key and SQL migration.
- Cron: check Workers triggers and logs. A sync processes a bounded batch, persists partial progress, and retries on errors; a Riot rate limit delays the next eligible sync. Recent windows are re-read for delayed match publication (48-hour overlap). Extremely delayed matches beyond that overlap are not guaranteed to be found.
- Cloudflare and Supabase free-tier limits apply, and a free database can become paused. Costs and availability depend on current provider plans. Monitor usage and logs.

## Local development (unchanged Node proxy)

Requires Node 22+. No application dependencies.

1. Copy .env.example to .env and configure RIOT_API_KEY privately.
2. Run `npm start` and open http://127.0.0.1:8787.
3. Connect your Riot ID and start a challenge. The local mode polls the visible selected challenge and persists progress in this browser only.
4. Run `npm test` and `npm run check`.

For local Worker development, copy non-secret origin settings as appropriate and set secrets through a gitignored .dev.vars file. Run `npx wrangler dev` and use the local Worker origin in cloud settings with the local frontend origin configured in wrangler.toml. Never commit .dev.vars. A deployed Worker is required for autonomous hosted sync.

## Match rules (unchanged)

- A–Z: all current champions, sorted by display name, frozen when the challenge starts.
- Ranked (Solo/Duo 420 and Flex 440), Draft Pick (400), or both.
- Select any number of the five roles. Playing any selected role is eligible; wrong or ambiguous roles do not count.
- Require 1, 2, 3 or 5 wins OR completed games per champion. Losses count as attempts; for wins-based challenges only wins advance. Always attempt to win.
- Matches begun before the campaign, wrong champion/queue/role, remakes and early-termination games do not count.
- Match IDs are deduplicated and sorted by end time; processing replays from the whole imported history to reconcile delayed matches.
- No historical matches from before campaign start, no manual match editing. Existing challenge rules cannot be altered.
- Multiplayer is available on the authenticated cloud backend. Trophies, achievements and Jokers are not included yet.

The cloud API takes only account lookup and validated rules on creation. It chooses the roster, patch, start time and match results itself. The database uses optimistic revisions to prevent overlapping sync requests from overwriting one another. Only the API can write progress. The original Node proxy remains available for local mode.

## Tests

`npm test` runs the existing challenge and Node proxy tests plus Worker tests with mocked Riot/Supabase interactions (auth, CORS, server-owned challenge creation, cron, retry, deduplication, pagination, concurrency and deletion). `npm run check` checks all application modules. Real provider deployment and Riot data access require your own secrets and are not covered by mock tests.

Official docs: https://developer.riotgames.com/docs/lol · https://developer.riotgames.com/policies/general · https://developers.cloudflare.com/workers/configuration/secrets/ · https://developers.cloudflare.com/workers/configuration/cron-triggers/ · https://supabase.com/docs/guides/getting-started/api-keys

## Enable individual player accounts (private pilot)

Existing single-owner mode remains active until you explicitly set the Worker secret `AUTH_ENABLED=true`. No current secrets or challenges are removed. The hosted web app discovers whether authentication is enabled from the Worker; normal players then never enter a backend URL or shared token. The frontend uses a pinned Supabase JavaScript client from jsDelivr for email/password signup, sign-in, session persistence, reset and logout.

1. In Supabase SQL Editor run `supabase/multiuser.sql`. This creates **new** tables with separate ownership and denies all direct client database access. The old table remains untouched.
2. In Supabase **Authentication → URL Configuration**, set Site URL to `https://earthsdirtiest.github.io/lol-coach/` and add the same exact URL to Redirect URLs. Enable the Email provider and keep email confirmation enabled.
3. In Supabase **Project Settings → API Keys**, copy the **publishable** key (starts with `sb_publishable_`), not your server secret.
4. In Cloudflare Worker Settings → Variables and Secrets add `SUPABASE_PUBLISHABLE_KEY` with that publishable value. Add `AUTH_ALLOWED_EMAILS` with your own email and private pilot testers' emails separated by commas. These settings are kept in Worker secrets for easy deployment; never replace the existing SUPABASE_SECRET_KEY with the publishable key.
5. Add `AUTH_ENABLED` as a secret with value `true`, deploy, and refresh the website. Use the registration page to create your own account, confirm the email and sign in. The shared legacy access token is no longer accepted by the user API once enabled.
6. To import your existing cloud challenges, open Supabase Authentication → Users, copy your own user ID (UUID), and run `supabase/import-owner.sql` after replacing the placeholder with your own UUID. This copies legacy progress without deleting the original. Link your Riot ID again; account linkage is deliberately kept separate from historical challenge data. Refresh the application.
7. For testers outside your Supabase organization, configure custom SMTP before inviting them: Supabase's default email delivery is restricted to project team members and has a low rate limit. See https://supabase.com/docs/guides/auth/auth-smtp. Run `supabase/account-approval.sql` before deploying the account approval Worker. Existing allowlisted emails and admins retain access; new registrations appear in Profile → Admin dashboard → Account approvals and can be approved after email confirmation. Keep public access off until Riot approval, centralized rate limiting, privacy policy and terms are in place. Only set `AUTH_ALLOW_PUBLIC=true` when you intentionally open the service.

Users receive a verified Supabase session. The Worker validates the session against Supabase Auth and uses the verified UUID in all challenge/profile queries. Client-supplied owner IDs and match histories are ignored. Profile Riot IDs are public lookups, not proof of Riot account ownership. The cron only uses the new user table after activation. Existing browser-only local challenges are not imported as trusted match history.

The local Node proxy and legacy mode remain available during setup. An authentication outage does not silently fall back to the shared token in hosted multi-user mode. For rollback, set AUTH_ENABLED=false; the original single-owner table remains isolated and owned challenge rows stay in their separate table. Before allowing public users, implement global Riot request budgeting and abuse controls.

## Enable optimized synchronization and admin dashboard

The existing multi-user system remains unchanged until `OPTIMIZATION_ENABLED=true`. These improvements are additive and deliberately staged to avoid breaking a working installation.

1. In Supabase SQL Editor run `supabase/optimization.sql` once. It creates normalized challenge match history, a shared short-lived match cache, regional API budget and daily metrics, and service-only RPC functions. Existing challenge rows and inline histories are retained during migration. The optimized worker moves inline histories into normalized rows atomically on sync (completed challenges are compacted gradually when read). No match is deliberately discarded.
2. In Authentication → Users, copy your own user **UUID**. In the Cloudflare Worker Settings → Variables and Secrets add `AUTH_ADMIN_USER_IDS` with that UUID (comma-separated if you intentionally nominate more admins). Do not use the Riot PUUID or email address. Admin authorization derives only from a verified Supabase session and this server-side list.
3. Add `OPTIMIZATION_ENABLED` with value `true`, deploy, and refresh. Open Profile → Admin dashboard. Verify the dashboard shows counts and metrics; sign in as a non-admin tester and verify the link is hidden and the endpoint returns 403.
4. Play a match, press Sync matches if needed, and confirm progress and metrics. The cron now considers one due challenge every minute; while optimization is disabled it retains the previous five-minute cadence.

### Behaviour and limits

- A transactional shared per-region rolling window permits at most 18 requests per second and 90 in two minutes, slightly below the Riot personal-key application allowance. All optimized Riot requests (account lookup, history IDs and match details) use the same gate; upstream 429 responses block the region for the reported retry period. Method/service limits may be lower. This budget only covers calls made by this Worker, not any other apps using your key.
- The match cache stores normalized participant summaries, not complete raw Riot responses. A database lease prevents concurrent downloads of the same region/match ID; successful entries expire after 30 days and are cleaned daily. Each challenge permanently retains its own normalized history separately. Cache hits permit a match shared by multiple players/challenges to be downloaded once during retention; a failed/expired lease may be retried.
- Idle challenges poll every 5, 10, 20, 40, then up to 60 minutes; discovering a new match returns to a three-minute interval. Manual sync may interrupt idle backoff after a three-minute lease/cooldown, but never overrides existing error/rate-limit delays. More concurrent challenges can wait longer in the fair due queue. Sync processes five new match details per optimized invocation, limiting Worker subrequests. Finished challenges stop syncing.
- The optimized backend writes only new normalized match rows and cached progress, using a revision-checked atomic commit; full history is replayed internally for accurate chronological validation. Lists return compact card summaries and only the currently open challenge's detailed roster/recent activity. Browser refreshes are slower on the home screen and paused when hidden. The admin dashboard includes aggregate metrics and a private pending-registration queue showing the email and verification status only to verified administrators.
- The admin dashboard shows registered and linked user counts, active and due challenges, stored/cache match counts, recent sync errors and API budget/cache usage per region (UTC). Metrics are retained for 30 days and the UI shows the last seven. The request counter is a conservative count of permits granted, including failed outbound requests; it is not a provider billing counter.
- The private pilot uses account approvals (with the original allowlist retained for existing testers). New users can register and verify email, but cannot link Riot IDs or use challenge endpoints until approved. Once Riot approves public use, `AUTH_ALLOW_PUBLIC=true` skips the approval gate, without bypassing email verification or ownership checks. Before allowing public users, obtain appropriate Riot approval and test production load, email delivery, privacy policy and terms. Free-tier CPU, database egress and storage limits still apply; measure the live installation before increasing usage.

If activation causes trouble, set `OPTIMIZATION_ENABLED=false`, allow deployment to complete, then immediately run `supabase/restore-inline.sql` to recreate inline histories (the UI can temporarily show incomplete progress between these steps). Do not delete the normalized tables. Restore preserves the old and new copies and increments revisions to invalidate stale sync jobs. Re-enable optimization only after troubleshooting. Database migration/real email and Riot traffic must be verified in the deployed installation; local tests mock these services.


## Quality-of-life update (December 2026)

Before deploying this release, apply `supabase/quality-of-life.sql` to the existing multi-user database. It adds server-only preferences/bug reports and enforces unique Riot PUUIDs with an immutable account link. Check for duplicate PUUIDs before migrating; do not delete or merge users automatically. Existing challenge and match data is retained. The migration is additive. If a Riot link is incorrect, the administrator must handle it separately; this does not verify ownership of a public Riot ID.

- My champions: a portrait grid with one enabled/disabled toggle per champion, search and enable/disable all. Everyone is enabled by default; prior not-owned selections are treated as disabled. Saved preferences are per authenticated account. A–Z still defaults to the full roster; opt into excluding disabled champions at challenge creation. Starting at a later champion rotates the eligible roster and wraps after Z. Skipping a current champion requires confirmation of non-ownership, creates a timestamped skip, and is never a completion.
- Manage challenges: rename, pause/resume, archive/restore, duplicate the configuration, or start a fresh run while retaining the original. Matches that overlap a pause/archive window do not count. Restart preserves the frozen roster and rules, but creates a new run and match history. The existing account challenge limit remains in effect.
- Challenge progress and match activity: individual attempts, wins/losses, win rates, eligible play time, completed/skipped/remaining counts, detailed rejection reasons, and activity filters. Existing automatic retry/backoff and deduplication are unchanged. Session notifications surface new completions, sync errors, and actions while the app is open.
- Profile: default role/mode, named rule presets, and bug reports. Reports are available in the private admin dashboard. New tables are service-role-only, with RLS enabled. No account data may be modified by a different signed-in user.
- `npm test` includes new engine, lifecycle, authorization, preferences, and bug-report tests. Live Riot services and actual match histories still require end-to-end testing with user accounts.


## Multiplayer (private lobbies)

Apply `supabase/multiplayer.sql` once, then deploy the updated Cloudflare Worker and frontend. Requires authenticated cloud tracking and the optimization migration. No additional hosting or client secrets are required.

- Open **Multiplayer** on the home screen (or choose Multiplayer in Start challenge). Create a Race or Co-op A–Z lobby and configure the normal challenge rules, including the shared roster and optional starting champion.
- Share the private 12-character invite code. Up to eight players with their own linked Riot accounts can join; two or more players must mark ready before the host starts. Rules and the roster are frozen on creation, and every collector starts at the same server timestamp.
- **Race:** each player completes the same roster independently; standings use completed champions and verified match completion times. The race remains active until everyone finishes or forfeits. **Co-op:** verified games from all active members contribute to one ordered roster; duplicate same-champion games are counted only once. The team completes the challenge together.
- This is not a League party creator: players may queue separately or together. No individual champion skips or restarts are permitted in multiplayer; host exclusions apply to everyone. Players see a warning before readying if the roster contains their disabled champions. Leaving an active run forfeits that player; existing verified contributions remain.
- Private lobby records are accessible only to the server role, and lobby membership/host permissions are checked in transactional RPCs. The Worker never returns other players’ PUUIDs, email addresses, or raw match histories. Existing solo runs remain separate. The lobby UI polls every 20 seconds; Riot match ingestion uses the existing backoff and cache. No client-submitted results count.


### Riot account unlink / first-time setup

Apply `supabase/riot-account-lifecycle.sql` after the multiplayer migration before deploying. It adds server-only account archives without deleting existing data. The authenticated profile API uses transaction-scoped RPCs: unlink hides all runs and disables sync, linking the original PUUID restores saved history and resumes previously active runs, and only an explicitly confirmed successful different-PUUID link removes that owner's old challenges and match rows. Another user's progress is never deleted. Waiting lobbies require the reconnected member to ready up again; when switching accounts, remaining players keep their runs and the host role transfers if needed. The same account can be restored regardless of a Riot display-name change. If another Rift Odyssea user has since claimed that Riot account, its uniqueness constraint must be satisfied before restoring.

After verified email and access approval, accounts without saved preferences choose a default role and queue. New challenges preselect these settings, which remain editable in Profile → Preferences and presets. None leaves the challenge role selection empty for the player to choose; All preselects the five supported roles. Players can link their Riot ID directly from first-time setup or finish setup and link later. Existing saved preferences are preserved.

### Champion Bingo

Apply `supabase/bingo.sql` after `supabase/riot-account-lifecycle.sql`, then deploy the Worker and frontend. The existing A–Z modes remain unchanged. Bingo is available for solo practice and private competitive multiplayer races. Players choose 3×3, 4×4 or 5×5 and Classic (any line), Double (two distinct lines), Four Corners, Cross (both diagonals), or Blackout. Every square requires one qualifying win with that champion, in any board order. Allowed roles and queues are checked against actual Riot match data; there is no patch-meta recommendation filter. The draw excludes disabled champions (and intersects enabled pools across all race participants), so players can adjust My Champions *before* starting. Randomized layouts shuffle the same drawn champions separately per player; Shared draws identical boards. A board stays fixed once the challenge starts.

The optional joker requires three qualifying wins with three distinct off-board champions. A player may then redeem it on one uncompleted square; the server verifies the entitlement and records the claim time. A race result uses verified match completion or joker claim time, not sync order. A provisional winner is shown until other connected contenders' scans cover the winning time plus two minutes, or those contenders finish their scans and finish the board themselves. The final winner is persisted. Account unlink suspends match tracking; disconnected members do not block settlement. Existing match-history polling and rate-limit protections are retained.
