# Design note: Xaman (spike, 2026-12-02)

Can xrplwright stand in for Xaman for a dapp that uses the browser
[`xumm`](https://www.npmjs.com/package/xumm) SDK? **Yes.** A proof of concept
ran the real `xumm` 1.8.1 browser bundle in Chromium with only Playwright
interception: `authorize()` through the sign-in popup, `user.account`,
`payload.createAndSubscribe()` with its WebSocket, and `payload.get()`
returning a blob signed with the test account's key. No request reached Xaman.

`xumm` has ~6.4k weekly downloads (`@gemwallet/api` ~3.5k, `@crossmarkio/sdk`
~2.2k, end of November 2026), so it is the most used browser wallet SDK of the three.

## What the SDK talks to

All of it happens in the page, so `context.route` and `context.routeWebSocket`
cover it (the context, not the page: the sign-in popup is a second page).

| Step | Request | What to answer |
| --- | --- | --- |
| Sign-in | popup `GET https://oauth2.xumm.app/auth?response_type=token&client_id=<api key>&state=...&redirect_uri=...` | An HTML page (served on that origin) that posts to `window.opener` the JSON string `{ source: 'xumm_sign_request_resolved', options: { full_redirect_uri } }` and closes. `full_redirect_uri` = `redirect_uri` + `?code=...&state=<state>&access_token=<jwt>&token_type=Bearer&expires_in=...` |
| Rejected sign-in | same popup | post `{ source: 'xumm_sign_request_rejected', options: { error_description } }` |
| Token (PKCE, non-implicit) | `POST https://oauth2.xumm.app/token` | `{ access_token: <jwt>, token_type, expires_in }`. The `xumm` wrapper uses the implicit flow, so it never calls this; `xumm-oauth2-pkce` used directly may |
| Profile | `GET https://oauth2.xumm.app/userinfo` (Bearer) | `{ sub: <address>, account: <address>, ... }` |
| Remembered session | `GET https://xumm.app/api/v1/jwt/ping` (Bearer) | `{ client_id, usertoken_uuidv4, sub, app_name }` |
| Create payload | `POST https://xumm.app/api/v1/jwt/payload` `{ txjson, options?, custom_meta? }` | `{ uuid, next: { always }, refs: { qr_png, websocket_status }, pushed }` |
| Payload state | `GET https://xumm.app/api/v1/jwt/payload/<uuid>` | `{ meta: { uuid, resolved, signed, cancelled, expired, ... }, payload: { tx_type, request_json, ... }, response: { hex, txid, account, signer, dispatched_result, ... }, custom_meta }` |
| Payload events | WebSocket `wss://xumm.app/sign/<uuid>` | `{ message: 'Welcome <uuid>' }`, `{ expires_in_seconds }`, `{ opened: true }`, then `{ payload_uuidv4, signed: true|false, txid, ... }`; answer `{"ping":true}` with `{ message: 'Right back at you!' }` |

Details found on the way:

- The API key must be a UUID, or the constructor throws.
- The JWT is never verified in the browser, only decoded: `sub` is the
  account. A JWT with any signature works for the SDK.
- Playwright tries the most recently added route first, so a catch-all
  route for Xaman's domains must be registered before the specific ones.
- `routeWebSocket` needs Playwright 1.48 or newer (the peer dependency is
  `>=1.40` today).

## Signing

- A transaction payload: autofill and sign with the account; submit it
  unless `options.submit === false` (Xaman submits by default), and report
  `dispatched_result`.
- `SignIn` (sign-in with proof of key ownership): not in `ripple-binary-codec`,
  but Xumm's codec fork (`xrpl-binary-codec-prerelease`, used by
  `verify-xrpl-signature`) defines it as TransactionType **999**. Encode it with
  that code and sign for real, so a backend checking `response.hex` with
  `verify-xrpl-signature` accepts it.
- Rejection: the WebSocket sends `signed: false` and the payload's `meta.cancelled` is true.

## Out of scope for 0.3.0

- **Payloads created by the dapp's backend** with `xumm-sdk` (API key and
  secret on the server). The backend talks to `xumm.app` directly, which
  the browser cannot intercept. A later option: a mock Xaman server run by
  xrplwright, for backends whose `xumm-sdk` endpoint can be configured
  (`Meta.setEndpoint`) in a test environment.
- A backend that verifies the Xaman JWT with Xaman (e.g. calls `/jwt/ping`
  server-side): it would reject the emulated JWT for the same reason.
- xApps (running inside Xaman) and push notifications.
