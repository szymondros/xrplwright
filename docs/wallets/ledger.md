# Ledger

For dapps that reach a Ledger hardware wallet running the XRP app over USB
(WebHID), with either Ledger stack:

| Stack | Tested with |
| --- | --- |
| `@ledgerhq/hw-transport-webhid` + `@ledgerhq/hw-app-xrp` | 6.36 / 6.39 |
| `@ledgerhq/device-management-kit` + `@ledgerhq/device-signer-kit-xrp` + `@ledgerhq/device-transport-kit-web-hid` | 1.11 / 0.2 / 1.2 |

`walletTest('ledger')`, or `walletKind: 'ledger'`. The page sees one Ledger
device in `navigator.hid`, already granted when the dapp asks for it (no
browser chooser). Its APDUs are answered in Node by an emulated XRP app that
signs with a real key.

```ts
import { decode } from 'xrpl';
import { expect, walletTest } from 'xrplwright';

const test = walletTest('ledger');
test.use({ fundWallet: true });

test('signs in with a Ledger', async ({ page, wallet }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Ledger' }).click();
  await page.getByRole('button', { name: 'USB' }).click();
  await expect(page.getByText(wallet.address)).toBeVisible();

  const signing = await wallet.waitForRequest((r) => r.command === 'signTransaction');
  expect(signing.data.tx).toMatchObject({ TransactionType: 'Payment', Account: wallet.address });
});
```

## Accounts

A Ledger derives its accounts from its recovery phrase, at
`44'/144'/<index>'/0/0`. Here:

- **Index 0 is the test's account**: `walletSeed`, or a fresh one (funded with
  `fundWallet: true`). So an onboarded test user works as a Ledger as it is.
- **Other indexes** are derived from that secret: the same secret always
  gives the same accounts. `wallet.accountAt(1)` is account index 1, to fund
  it or to check what the dapp shows.
- **With a BIP39 recovery phrase as `walletSeed`** (12 to 24 words), every index
  is derived exactly as a real Ledger with that phrase derives it.

ed25519 paths (curve flag `0x80`) get an ed25519 account: index 0 if the
test's account is ed25519, otherwise a derived one (not a real Ledger
derivation).

## Requests

| `command` | When | Prompt | `data` |
| --- | --- | --- | --- |
| `getAddress` | the dapp reads an address | only when shown on the device (`display` / `checkOnDevice`) | `path`, `curve`, `display` |
| `signTransaction` | the dapp sends a transaction to sign | yes | `path`, `curve`, `hex` (the bytes signed), `tx` (decoded) |
| `getAppConfiguration` | `hw-app-xrp`'s `getAppConfiguration()` | no | |
| `openApp` | the Device Management Kit opens the XRP app (see `appOpen`) | yes | `app` |

A rejection (`wallet.rejectNext()`) answers status `0x6985`, as when the user
refuses on the device: `hw-app-xrp` throws a `TransportStatusError` with
`statusCode` 27013, and the Device Management Kit reports an error.

The device signs the transaction bytes it receives, as a real one does: the
dapp autofills it (Sequence, Fee, `SigningPubKey`) and submits the signed blob
itself, so a fresh account needs `fundWallet: true` when the dapp autofills.

## Device states

Set these on `wallet` before the step that should meet them:

| Property | Default | Effect |
| --- | --- | --- |
| `model` | `'nanoX'` | `'nanoS'`, `'nanoSP'`, `'nanoX'`, `'stax'`, `'flex'`: the USB product ID and name the page sees. Set it before the dapp lists devices |
| `locked` | `false` | Every command answers `0x5515` (locked). The Device Management Kit asks the user to unlock (`unlock-device`) and goes on once you set it back to `false` |
| `appOpen` | `true` | `false`: the device is on its dashboard. XRP commands answer `0x6E01`; the Device Management Kit opens the app (an `openApp` prompt: approve, or `rejectNext()` to refuse) |

```ts
test('asks to unlock the Ledger', async ({ page, wallet }) => {
  wallet.locked = true;
  // ...start the dapp's Ledger flow...
  await expect(page.getByText('Unlock your Ledger')).toBeVisible();
  wallet.locked = false;
  // ...the flow goes on
});
```

## Debugging

`DEBUG=xrplwright:ledger npx playwright test` logs every APDU and the
device's answer.

## Not supported

- Bluetooth (`navigator.bluetooth`, the Device Management Kit's web-ble
  transport): use USB in tests; the signing is the same.
- Other Ledger apps, firmware updates, app installation, Ledger Live.
- Blind signing settings, multisign.

The protocol as read from both stacks: [design/ledger.md](../design/ledger.md).
