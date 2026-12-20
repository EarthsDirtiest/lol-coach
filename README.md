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
- No multiplayer, trophies, achievements or Jokers.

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
7. For testers outside your Supabase organization, configure custom SMTP before inviting them: Supabase's default email delivery is restricted to project team members and has a low rate limit. See https://supabase.com/docs/guides/auth/auth-smtp. The allowlist restricts backend access even if others can register. Keep public access off until Riot approval, centralized rate limiting, privacy policy and terms are in place. Only set `AUTH_ALLOW_PUBLIC=true` when you intentionally open the service.

Users receive a verified Supabase session. The Worker validates the session against Supabase Auth and uses the verified UUID in all challenge/profile queries. Client-supplied owner IDs and match histories are ignored. Profile Riot IDs are public lookups, not proof of Riot account ownership. The cron only uses the new user table after activation. Existing browser-only local challenges are not imported as trusted match history.

The local Node proxy and legacy mode remain available during setup. An authentication outage does not silently fall back to the shared token in hosted multi-user mode. For rollback, set AUTH_ENABLED=false; the original single-owner table remains isolated and owned challenge rows stay in their separate table. Before allowing public users, implement global Riot request budgeting and abuse controls.
