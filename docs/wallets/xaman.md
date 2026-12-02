# Xaman

For dapps using the browser [`xumm`](https://www.npmjs.com/package/xumm) SDK
(tested with 1.8.1): `walletTest('xaman')`, or `walletKind: 'xaman'`.

Xaman is a phone app, so there is no extension to stand in for. Instead the
wallet answers the SDK's requests to Xaman (the sign-in popup, the payload
API and its WebSocket) through Playwright's routing of the browser context.
Nothing reaches Xaman, and the dapp needs no change: any UUID works as its API key.

```ts
import { expect, walletTest } from 'xrplwright';

const test = walletTest('xaman');

test('signs in and pays', async ({ page, wallet }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Connect Xaman' }).click();
  await expect(page.getByText(wallet.address)).toBeVisible();
  // ...
  const payment = await wallet.waitForRequest(
    (r) => r.command === 'payload' && r.data.txjson?.TransactionType === 'Payment',
  );
  expect(payment.data.txjson).toMatchObject({ Amount: '1500000' });
  expect(await wallet.payloadResult(payment.data.uuid!)).toMatchObject({ dispatchedResult: 'tesSUCCESS' });
});
```

## Requests

| `command` | When | Prompt | `data` |
| --- | --- | --- | --- |
| `signin` | `xumm.authorize()` opens the sign-in popup | yes | `clientId` (the dapp's API key), `redirectUri` |
| `payload` | `xumm.payload.create()` / `createAndSubscribe()` | yes | `uuid`, `txjson`, `options`, `custom_meta` |

A remembered session (the SDK's JWT in `localStorage`) signs in again
without a popup, and without a `signin` request.

## What the dapp gets

| SDK call | Result |
| --- | --- |
| `authorize()` | `{ jwt, me, sdk }`; `me.sub` and `user.account` are the wallet's address. Declined: resolves with an `Error` (`Sign In rejected`) and emits `error` (the SDK does not throw) |
| `payload.create(tx)` | `uuid`, `next.always`, `refs` (the QR and sign pages are blank stand-ins) |
| `payload.subscribe` / `createAndSubscribe` | WebSocket events: `opened`, then `{ signed: true\|false, txid, ... }` |
| `payload.get(uuid)` | `meta.signed`, `meta.resolved`; `response.hex` (the signed blob), `response.txid`, `response.account`, `response.dispatched_result` |
| `payload.cancel(uuid)` | `result.cancelled` (false once the payload is resolved) |

Payloads:

- **Transactions** (`txjson` or `txblob`): autofilled and signed with the
  account. Like Xaman, the wallet also submits them and waits for
  validation, unless `options.submit` is `false`; `dispatched_result` is the
  engine result (`tesSUCCESS`, `tecUNFUNDED_PAYMENT`, ...). A failed
  transaction is still `signed: true`, as in Xaman.
- **`SignIn`** (sign-in with proof of key ownership): signed for real, with
  Xaman's TransactionType 999, so a backend checking `response.hex` with
  [`verify-xrpl-signature`](https://www.npmjs.com/package/verify-xrpl-signature)
  accepts it. Fields such as `Memos` (e.g. a challenge) are signed too.
- **Rejected** (`wallet.rejectNext()`): `signed: false`, `response.hex` null.
- **Not signable** (e.g. autofill fails on an unfunded account): resolved as
  not signed; the test log shows a warning, and `wallet.payloadResult(uuid)`
  has the `error`.

`wallet.payloadResult(uuid)` resolves with `{ signed, hex, txid, dispatchedResult, error? }`
once the wallet has answered.

## Not supported

- **Payloads created by the dapp's backend** (`xumm-sdk` with an API key
  and secret on the server): the backend talks to Xaman directly, which the
  browser cannot intercept.
- A backend that **verifies the Xaman JWT** with Xaman: the emulated JWT is
  not signed by Xaman.
- xApps (dapps running inside Xaman), push notifications, multisign, payload
  expiry, the deprecated `xumm-sdk` platform endpoints.

## Notes

- Requires Playwright 1.48 or newer (WebSocket routing).
- The routes are added to the browser context, so the sign-in popup is
  covered. A `page.route()` of your own that matches Xaman's URLs takes
  precedence over them.
- The protocol as read from the SDK: [design/xaman.md](../design/xaman.md).
