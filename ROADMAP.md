# Roadmap

xrplwright aims to be the default way to end-to-end test XRP Ledger dapps:
every popular wallet emulated, real signatures, real ledger. Priorities follow
what most XRPL dapps need, not one application.

Versions are `0.x`: a minor version may change the API, but a renamed or
removed API keeps working for one minor version as `@deprecated`, and
`CHANGELOG.md` gets a "Migration" note.

| Version | Theme | Contents | Status |
| --- | --- | --- | --- |
| 0.1.0 | First release | Crossmark wallet, ledger helpers, CLI, `npm init xrplwright` | released |
| 0.2.0 (2026-11-26) | Second wallet | Wallet registry (the `wallet` fixture's type follows `walletKind`), `wallet.account` (`wallet.wallet` deprecated), **GemWallet**, docs split into pages | released |
| 0.3.0 (2026-12-02) | Xaman | Xaman for dapps using the browser `xumm` SDK (sign-in, payloads), by intercepting the Xaman API. Payloads created by a dapp's backend are out of scope. Removes the deprecated `wallet.wallet` | released |
| 0.4.0 | Ledger | Ledger hardware wallet through an emulated WebHID device speaking the XRP app's APDUs (both `hw-app-xrp` and the Device Management Kit) | in progress |
| 0.5.0 | WalletConnect | A real WalletConnect wallet client in Node answering the dapp's session | planned |
| later | Ledger tooling | Local `rippled` in standalone mode (no faucet, fast, deterministic, immune to Testnet outages), helpers for tokens, AMM, NFTs, MPTs, escrow; `expect` matchers for transactions | ideas |
| later | Xaman server mode | A mock Xaman API for dapp backends using `xumm-sdk`, whose endpoint can be pointed at it in a test environment (`setEndpoint`). Would cover sign-in flows like Soil's, where the backend creates the payload; needs the backend to make its Xaman endpoint configurable and reach the mock | ideas |
| later | More wallets | Seen in real dapps' pickers: MetaMask (XRPL Snap), D'CENT, Bitget Wallet, Joey | ideas |
| later | Tooling | `npm init xrplwright` asks which wallet the dapp uses; tests pass on Node 24 (Playwright's loader fails on `xrpl` there) | ideas |
| later | App flows | Small optional helpers: TOTP codes for 2FA, an email `inbox` with adapters (Mailpit, Mailosaur, ...) | ideas |

## Next up

Done in order; tick and move on.

Before 0.3.0 (maintenance, no new version needed):

- [ ] A green run of the `testnet` CI job (Actions → ci → Run workflow); it was
      red at the 0.2.0 release because of a Testnet faucet outage
- [x] Run a real dapp's e2e suite against xrplwright 0.2.0 now that Testnet is back
      (all tests that need no onboarded user pass; the onboarded-user tests need `E2E_WALLET_SEED`)
- [x] Release workflow: publish each package independently and skip a version
      that is already on npm, so one failure doesn't block the other
- [ ] Commits authored with the maintainer's GitHub identity (`git config user.email`)

0.3.0 (Xaman):

- [x] Spike: read the `xumm` browser SDK and confirm the Xaman API can be
      intercepted (sign-in, payload create, payload status / websocket):
      yes, see [docs/design/xaman.md](docs/design/xaman.md)
- [x] Driver, tests against the real SDK, an `examples/` dapp, `docs/wallets/xaman.md`
- [x] Remove `wallet.wallet`; migration note in `CHANGELOG.md`
- [x] Peer dependency `@playwright/test >= 1.48` (`routeWebSocket`)

0.4.0 (Ledger):

- [x] Spike: emulate a Ledger device with the XRP app behind a fake `navigator.hid`,
      for both Ledger stacks: yes, see [docs/design/ledger.md](docs/design/ledger.md)
- [x] Decide how accounts map to derivation paths: index 0 = the account, other
      indexes derived; with a recovery phrase, derived like a real Ledger
- [x] Driver, tests against both real stacks, `docs/wallets/ledger.md` (no `examples/` dapp:
      Ledger ships no browser build; Soil is the real-app check)
- [x] Check it on Soil's Ledger option (USB): sign-in, refusal, account list

## How a feature lands

1. Implement in this repo with tests (`packages/xrplwright/tests`) and, for a
   wallet, a small dapp in `examples/` that uses the wallet's real SDK.
2. Check it against a real dapp's e2e suite before the release.
3. Release: see `CONTRIBUTING.md`.
