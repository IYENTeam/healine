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
- ptbook currently expects a Guuey-issued token and gates measured data on a native-pool subject. Agree on the new user delegation contract and map a synthetic imported-sleep fixture before enabling live turns. Login and device testing method are pending; the provisional mobile OIDC screen is not a decision on either.
- For staging, set `EXPO_PUBLIC_HEALINE_AGENT_URL=https://healine-agent-staging.changeroa.workers.dev/v1/coach/turn` and `EXPO_PUBLIC_PTBOOK_MEDIA_ORIGIN=https://ptbook-staging.changeroa.workers.dev`. Set the public login parameters only after the identity scheme is confirmed. No app client secret is supported.

Run `npm ci --prefix agent`, then `npm --prefix agent run typecheck`, `npm --prefix agent test` and `npm --prefix agent run build` from `mobile/`. The last command bundles the Worker without deploying it.

## Acceptance checks on both platforms

- In the development preview, compare all four titles and states against the approved light and dark designs on a narrow screen and with large system text. In the two broken-card examples, check that only the middle slot becomes text. The valid failed sleep card must still show 조회 실패 inside its card.
- With an isolated test user, sign in, test rejection and expiry, and verify another test user's records are not visible. With an unconnected test account, confirm a new plan saves the default targets even when `get_sleep` returns the short-sleep example. With a mapped test account, verify short imported sleep can reduce new targets. After logging progress, request the same KST date again and confirm the saved targets and progress are unchanged. Log a linked set and then an exercise outside the plan; only the linked set should count. Check the observation-free feedback.
- Record a meal, correct it, then re-read totals for the same KST date. Verify the original meal is replaced and the totals change. Check a date with no meals. Verify imported, example, unconnected, empty and failed sleep with appropriate staging fixtures.
- Request a meal photo and a squat video link. Open each from the reply, use test media, and verify the existing signed route and resulting analysis. Do not put signed URLs, tokens, or real user health data in screenshots or test reports.

`npm run format:check`, `npm run typecheck` and `npm test` check source and contracts. `npm run bundle` exports JavaScript for both platforms without Hermes bytecode. These checks do not install or execute a native binary and do not replace the checks above.
