# Healine mobile coaching

The Expo development build is the native client for IYEN-27. It renders four fixed card types in a conversation and opens the existing signed ptbook upload pages in the browser. It does not run GGUI or persist health data or login tokens on the device. Chat is scoped to the current app session; saved exercise and meal records remain on the server.

## Run locally

Use Node 22 and install Xcode or the Android SDK for the platform you want to test.

```sh
cd mobile
npm ci
npx expo run:ios # or: npx expo run:android
npm start
```

The development build offers **가상 데이터로 카드 미리보기** without authentication. It exercises the production parser and components with synthetic data.

## Connect the dedicated staging Agent

The app posts to the Worker at `/v1/coach/turn`. The Worker authenticates each turn, routes by verified subject and thread to the `HealineCoach` Durable Object, and returns a complete JSON reply. The same card fences are rendered in reply order. DO storage holds recent dialogue and receipts for attempted turns for 24 hours of inactivity; credentials are not stored. Use synthetic test data until staging acceptance is complete.

- `HEALINE_COACH` binds the `HealineCoach` DO. Attach isolated healine `HEALINE_DB` (D1) and `HEALINE_MEDIA` (R2). The coach does not copy ptbook records or uploads into those bindings.
- Set `HEALINE_MODEL` to the dedicated model ID and `HEALINE_MODEL_API_KEY` as a Worker Secret. Set `PTBOOK_MCP_URL` to the separate staging ptbook HTTPS `/mcp/` endpoint. Never supply production IDs, endpoints, keys or user data.
- `HEALINE_AUTH` is a private Service Binding. Its `POST /v1/session` receives the mobile bearer and must verify it, returning `{subject, mcpBearer}` for the same user or `401`/`403`. The MCP token must be scoped to that user and accepted by staging ptbook. Neither an anonymous nor an operator-token fallback is supported. The checked-in config cannot serve authenticated turns without those bindings. Do not use it to overwrite provisioned staging bindings.
- For the desktop staging check, set `EXPO_PUBLIC_GOOGLE_CLIENT_ID` to the public Google OAuth web client ID, `EXPO_PUBLIC_HEALINE_AGENT_URL=https://healine-agent-staging.changeroa.workers.dev/v1/coach/turn` and `EXPO_PUBLIC_PTBOOK_MEDIA_ORIGIN=https://ptbook-staging.changeroa.workers.dev`. Run `npx expo start --web` or export with `npm run bundle:web`. Register the exact web origin with Google and set the same origin as `HEALINE_STAGING_WEB_ORIGIN` on the staging Agent. The browser keeps the Google ID token in memory only; sign-out or reload clears it.
- Bind the staging authentication Worker as `HEALINE_AUTH`. That Worker validates the Google ID token and authorizes the account, returning `{subject, mcpBearer}` only to the Agent. The Agent sends the scoped credential only to the configured isolated ptbook MCP. Do not put an ID token, server credential, or OAuth client secret in Expo settings.
- Verify login and MCP access separately against the existing isolated staging services. Sign in with an allowed Google account: `/v1/coach/session` validates the browser token and local settings without calling MCP. Then use desktop Expo web to save a synthetic test record through `/v1/coach/turn` and retrieve it in a separate turn for the same KST date. This checks that the existing ptbook staging MCP accepts the user-scoped `mcpBearer` returned by `HEALINE_AUTH` for both operations. Do not copy the credential into the browser, logs, or test evidence. Preserve the existing isolated bindings and leave production settings unchanged.

Run `npm ci --prefix agent`, then `npm --prefix agent run typecheck`, `npm --prefix agent test` and `npm --prefix agent run build` from `mobile/`. The last command bundles the Worker without deploying it.

## Deploy only to the isolated desktop staging environment

Use clean checkouts at the two approved PR head SHAs. Do not deploy the default Wrangler configs. In ptbook `mcps/ptbook`, use `wrangler.staging.jsonc` for the Worker and the `ptbook-staging` D1. Verify the D1 and R2 targets before applying `d1 migrations apply ptbook-staging --remote -c wrangler.staging.jsonc` and `d1 execute ptbook-staging --remote -c wrangler.staging.jsonc --file fixtures/staging-sleep.sql`. The latter installs only synthetic November 6-7 KST sleep; never copy an operational D1 dump. Configure the deployer's staging-only media credentials separately if testing media.

In healine `mobile/agent`, deploy `wrangler.auth.staging.jsonc` as a private service before deploying `wrangler.staging.jsonc` for the Agent. Set `GOOGLE_ALLOWED_EMAIL` on the auth Worker and `PTBOOK_STAGING_ALLOWED_SUB` on both auth and ptbook to the designated account's Google subject, confirmed by the tester in a private session. Provision the same fresh random `PTBOOK_STAGING_JWT_SECRET` (at least 32 bytes) only on those two staging Workers. Without these bindings authentication fails closed. The Agent uses the checked-in LiteLLM URL and model; set only the dedicated key as `HEALINE_MODEL_API_KEY` on the Agent. Login can be checked without the model key; turns require it. Use each staging config explicitly with `wrangler deploy -c <config> --tag <sha>` and with Worker secret commands.

Build Expo web from the healine SHA with `npm run bundle:web` and the public variables documented above (use the same client ID as `wrangler.auth.staging.jsonc`). Publish `dist` to `healine-staging-web-pages` on its production branch to serve the fixed staging URL, tagging it with `--commit-hash <sha>`. Report the Pages URL, source SHAs and actual deployed Worker versions. Never put credentials or test tokens in deployment evidence.

## Desktop browser acceptance

- In the development preview, compare all four titles and states against the approved light and dark designs in desktop Expo web. In the two broken-card examples, check that only the middle slot becomes text. The valid failed sleep card must still show 조회 실패 inside its card.
- Sign in as the isolated staging owner, verify an incorrect token is rejected, and check sign-out and reload. With an unconnected test account, confirm a new plan saves the default targets even when `get_sleep` returns the short-sleep example. With a mapped test account, verify short imported sleep can reduce new targets. After logging progress, request the same KST date again and confirm the saved targets and progress are unchanged. Log a linked set and then an exercise outside the plan; only the linked set should count. Check the observation-free feedback.
- Record a meal, correct it, then re-read totals for the same KST date. Verify the original meal is replaced and the totals change. Check a date with no meals. Verify imported, example, unconnected, empty and failed sleep with appropriate staging fixtures.
- Request a meal photo and a squat video link. Open each from the reply, use test media, and verify the existing signed route and resulting analysis. Do not put signed URLs, tokens, or real user health data in screenshots or test reports.

`npm run format:check`, `npm run typecheck` and `npm test` check source and contracts. `npm run bundle` exports JavaScript for both platforms without Hermes bytecode. Run `npm run bundle:web` for the desktop bundle. Native device and simulator acceptance is outside this round.
