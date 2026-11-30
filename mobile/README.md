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

The development build offers **가상 데이터로 카드 미리보기** without authentication. It exercises the production parser and components with synthetic data. To connect the test coach, set the public values in `.env.example` in a local `.env` and restart Metro. The OIDC public client must allow authorization code with PKCE and register `healine-coach://oauth`; never configure a client secret in the mobile app. Guuey must accept the resulting ID token. Confirm the provider setup in staging before enabling it for users.

## Connect ptbook in staging

`agent/guuey.json` is a deployment template, not a deployed service. It reuses the Guuey runtime and ptbook MCP via per-user federation. `agent/coach.md` emits the card envelope that `src/cards.ts` validates. The checked-in MCP endpoint uses the reserved `.invalid` domain so the template cannot send requests to production. Do not deploy it as-is.

1. Have the service owner deploy the ptbook plan fix to a separate Worker with a new D1 database, R2 bucket and media signing key. Apply the ledger migration to staging D1 and seed only authorized test fixtures for sleep, including the imported-sleep tables for the mapped test account. Do not copy production bindings, secrets or user data.
2. Set the Worker's `PTBOOK_APP_ID` to the staging Guuey app ID and map the authorized native-pool test subject and its fixture subject with `PTBOOK_OWNER_SUB` and `PTBOOK_HEALINE_SUB`. In a staging deployment copy of `agent/guuey.json`, replace the placeholder with the isolated Worker's HTTPS `/mcp/` URL (including the trailing slash). Keep `federate: true` and leave the production Worker and app untouched.
3. Set `EXPO_PUBLIC_PTBOOK_MEDIA_ORIGIN` to the same staging Worker origin (without `/mcp/`). Without it signed upload URLs are not opened by the app. Set the staging Guuey invoke endpoint and public OIDC settings before running the device checks.

The current ptbook source gates measured data on both the owner subject and the native-pool auth mode. A generic BYO OIDC session is not proof of access to measured sleep. Verify the native-pool sign-in, subject mapping, and imported date range with the service owner. Imported sleep currently covers 2026-11-01 through 2026-11-07 in the source reviewed for this ticket. The sample is not a live wearable feed.

## Acceptance checks on both platforms

- In the development preview, compare all four titles and states against the approved light and dark designs on a narrow screen and with large system text. In the two broken-card examples, check that only the middle slot becomes text. The valid failed sleep card must still show 조회 실패 inside its card.
- With an isolated test user, sign in, test rejection and expiry, and verify another test user's records are not visible. With an unconnected test account, confirm a new plan saves the default targets even when `get_sleep` returns the short-sleep example. With a mapped test account, verify short imported sleep can reduce new targets. After logging progress, request the same KST date again and confirm the saved targets and progress are unchanged. Log a linked set and then an exercise outside the plan; only the linked set should count. Check the observation-free feedback.
- Record a meal, correct it, then re-read totals for the same KST date. Verify the original meal is replaced and the totals change. Check a date with no meals. Verify imported, example, unconnected, empty and failed sleep with appropriate staging fixtures.
- Request a meal photo and a squat video link. Open each from the reply, use test media, and verify the existing signed route and resulting analysis. Do not put signed URLs, tokens, or real user health data in screenshots or test reports.

`npm run format:check`, `npm run typecheck` and `npm test` check source and contracts. `npm run bundle` exports JavaScript for both platforms without Hermes bytecode. These checks do not install or execute a native binary and do not replace the checks above.
