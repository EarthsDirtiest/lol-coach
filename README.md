# Rift Odyssey

A fresh solo League of Legends A–Z challenge tracker, replacing the unused coaching project. The previous main branch is preserved as archive/riftcoach.

## Run locally

Requires Node.js 22 or newer. No npm dependencies.

1. Copy .env.example to .env.
2. Put a **Riot-approved key for Rift Odyssey** in RIOT_API_KEY. Do not commit the file or send the key in chat. Riot approval of another product is not transferable automatically.
3. Run **npm start** and open http://127.0.0.1:8787.
4. Connect your Riot ID (GameName#TAG), select the region, and start a challenge.

The app retrieves the current English roster from Riot Data Dragon; frozen rosters retain their patch. It polls the selected active challenge every two minutes while visible and provides a manual sync button. Public Riot ID lookup is not verified account ownership. Challenge configuration and imported normalized match activity are saved in the current browser's local storage; clearing browser data deletes that progress. No cloud account, multiplayer, trophies, achievements or Jokers.

## GitHub Pages

The static frontend is made of index.html, styles.css, app.js, and engine.js. Configure GitHub Pages to deploy from the main branch and root directory. Pages is currently not enabled; private repositories may require an eligible paid GitHub plan. Do not make the repository public without deciding to do so.

GitHub Pages cannot run the Node backend or protect a Riot API secret. To connect a Pages frontend to Riot, deploy server.mjs plus the frontend files and engine.js to an HTTPS-capable Node host (Node 22 or newer). Set environment variables:

- RIOT_API_KEY: Approved application secret.
- HOST: 0.0.0.0
- PORT: Host-provided port.
- API_ACCESS_TOKEN: Strong random personal access token, mandatory for a hosted server.
- ALLOWED_ORIGIN: Your Pages origin, e.g. https://earthsdirtiest.github.io (no path).

In the site Connection Settings, enter the HTTPS backend origin and personal backend access token. The token is stored in this session only. The Riot key never reaches the browser.

Alternatively host only the Node app, which serves both frontend and API on the same origin; set the backend URL in Settings to that same HTTPS origin. A local Node server is fully functional without Pages.

## Match rules

- A–Z: all current champions, sorted by display name, frozen when the challenge starts.
- Ranked (Solo/Duo 420 and Flex 440), Draft Pick (400), or both.
- Select any number of the five roles. Playing any selected role is eligible; wrong or ambiguous roles do not count.
- Require 1, 2, 3 or 5 wins OR completed games per champion. Losses count as attempts; for wins-based challenges only wins advance. Always attempt to win.
- Matches begun before the campaign, wrong champion/queue/role, remakes and early-termination games do not count.
- Match IDs are deduplicated and sorted by end time; processing replays from the whole imported history to reconcile delayed matches.
- No historical matches from before campaign start, no manual match editing. Existing challenge rules cannot be altered.

## Tests

Run npm test and npm run check. The tests use synthetic fixtures and mocked HTTP; real live Riot access requires a configured approved key. See Riot docs: https://developer.riotgames.com/docs/lol and https://developer.riotgames.com/policies/general.

