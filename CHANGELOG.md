# Changelog

All notable changes to `xrplwright` and `create-xrplwright`. The project follows
[semantic versioning](https://semver.org); while it is `0.x`, minor versions may
change the API.

## Unreleased (0.4.0)

### Added

- **Ledger** (USB): dapps using `@ledgerhq/hw-transport-webhid` + `@ledgerhq/hw-app-xrp`
  or the Device Management Kit + `@ledgerhq/device-signer-kit-xrp` get an
  emulated Ledger with the XRP app in `navigator.hid`: addresses, signatures
  (long transactions in chunks), refusals (0x6985), and device states
  (`locked`, `appOpen` with the app-opening flow, `model`). Index 0 is the
  test's account; other indexes are derived, exactly like a Ledger when the
  secret is a recovery phrase. `walletTest('ledger')`, `wallet.accountAt(index)`.
  See `docs/wallets/ledger.md`.
- BIP39 recovery phrases as secrets (`walletSeed`, `walletFromSecret`):
  the account at `44'/144'/0'/0/0`. `walletFromMnemonic(mnemonic, path)`, `ledgerPath(index)`.
- `DEBUG=xrplwright:ledger` logs the Ledger's APDUs.

## 0.3.0 (2026-12-02)

### Added

- **Xaman**: dapps using the browser `xumm` SDK (1.8.1) sign in
  (`authorize()`, remembered sessions) and get payloads signed: transactions
  (submitted unless `options.submit` is false) and `SignIn`, signed so that
  `verify-xrpl-signature` accepts it. `walletTest('xaman')`,
  `wallet.payloadResult(uuid)`. See `docs/wallets/xaman.md`. Payloads created
  by a dapp's backend are not covered.

### Removed

- `wallet.wallet` (deprecated in 0.2.0): use `wallet.account`.

### Changed

- Peer dependency `@playwright/test >= 1.48` (was `>= 1.40`), for WebSocket routing.

### Migration

- Replace `wallet.wallet` with `wallet.account`.
- Use Playwright 1.48 or newer.

## 0.2.0 (2026-11-26)

### Added

- **GemWallet**: dapps using `@gemwallet/api` (3.8.0) connect, sign messages,
  sign and submit transactions (payments, trust lines, NFTs, offers, account
  settings, bulk submission). See `docs/wallets/gemwallet.md`.
- `walletTest(kind)`: a `test` whose `wallet` is that wallet, typed for it:
  `walletTest('gemwallet')`.
- `wallet.account` (the `xrpl.Wallet`) and `wallet.name` on every wallet.
- `ledger.network` (`mainnet`, `testnet`, `devnet`, `custom`) and `engineResult(response)`.
- `ledger.fund()` (and so `fundWallet: true`) retries when the faucet or the node is
  briefly unavailable (5xx, 429, dropped connection): 5 attempts with backoff,
  set with `new XrplLedger(url, { faucetAttempts, faucetRetryDelayMs })`.
- `createWallet(kind, options)` and `WALLETS`, to use a wallet driver without the fixtures.
- Docs split into pages under `docs/` (index: `docs/README.md`), one page per
  wallet, and a `ROADMAP.md`. The npm README now links to the docs of the
  published version.

### Changed

- Crossmark reports `type: 'mainnet'` for mainnet nodes (it said `custom`).

### Deprecated

- `wallet.wallet`: use `wallet.account`. The alias is removed in 0.3.0.

### Migration

Nothing breaks. Replace `wallet.wallet` with `wallet.account` before 0.3.0.

## 0.1.0

First release.

- Crossmark wallet emulation: detection, session handshake, `SignIn` with and
  without a hex challenge, `sign`, `sign-and-submit`, `submit`.
- Wallet control: `rejectNext()`, `approveNext()`, `waitForRequest()`, `requests`.
- Accounts from a family seed, a hex private key or secret numbers; fresh
  accounts funded from the faucet (`fundWallet`).
- `XrplLedger`: `fund`, `xrpBalance`, `tokenBalance`, `setTrustline`,
  `signAndSubmit`, `waitForXrpBalance`.
- `loadDotenv()` for Playwright configs.
- CLI: `init`, `new-wallet`, `address`, `fund`.
- `npm init xrplwright`: a separate e2e project, or e2e tests inside an existing one.
