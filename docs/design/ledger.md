# Design note: Ledger (spike, 2026-12-02)

Can xrplwright stand in for a Ledger hardware wallet running the XRP app?
**Yes, over WebHID.** A proof of concept replaced `navigator.hid` with a fake
device whose reports go to Node, where an emulated XRP app answers. Both
Ledger stacks that XRPL dapps use got an address and a signature from it,
and the signed blob decodes to the expected transaction and passes
`verifySignature`:

| Stack | Weekly downloads (end of Nov 2026) | Result |
| --- | --- | --- |
| `@ledgerhq/hw-transport-webhid` + `@ledgerhq/hw-app-xrp` (6.x, the classic one) | ~14k (`hw-app-xrp`) | works |
| `@ledgerhq/device-management-kit` 1.11 + `device-signer-kit-xrp` 0.2 + `device-transport-kit-web-hid` 1.2 (Soil uses it) | ~3k (`device-signer-kit-xrp`) | works |

Both stacks talk to the same device protocol, so one emulated device covers both.

## The fake WebHID device (in the page)

`Navigator.prototype.hid` is replaced before the page's scripts run with an
object that has `getDevices()`, `requestDevice()` (grants the one device; no
chooser, no user gesture needed), `addEventListener('connect'|'disconnect')`.
The device:

| Member | Value |
| --- | --- |
| `vendorId` | `0x2c97` (Ledger) |
| `productId` | model in the high byte: Nano S `0x10`, Nano X `0x40`, Nano S Plus `0x50`, Stax `0x60`, Flex `0x70`; e.g. `0x4011` |
| `productName` | e.g. `Nano X` |
| `open()`, `close()`, `opened` | |
| `sendReport(0, data)` | forwards the 64-byte report to Node through an exposed binding |
| `oninputreport` / `addEventListener('inputreport')` | receives the device's reports as `{ data: DataView, reportId: 0, device }` |

What the stacks use: the DMK transport reads `productId`, `productName`,
`vendorId`, calls `getDevices`, `requestDevice({ filters: [{ vendorId }] })`,
`open`, `close`, `sendReport`, and sets `oninputreport`; the classic transport
uses the same plus `addEventListener('inputreport')`.

## HID framing (in Node)

Each report is 64 bytes: channel (2 bytes, echoed back), tag `0x05`,
sequence index (2 bytes); the first packet then carries the APDU length (2
bytes), then data, zero-padded. Responses are framed the same way, with the
status word (`90 00` for success) at the end of the response data.

## The XRP app (in Node)

| APDU | Command | Answer |
| --- | --- | --- |
| `B0 01 00 00` | GetAppAndVersion (DMK, before every action) | format `01`, name `XRP`, version, flags: the app is open, so DMK never sends `OpenApp` |
| `E0 06 00 00` | GetAppConfiguration | `[flags, major, minor, patch]` |
| `E0 02 p1 p2` | GetAddress: data = path (count + 4 bytes each); `p1` 1 = show on device; `p2` curve `0x40` secp256k1 / `0x80` ed25519, `| 0x01` = chain code | `[pkLen][publicKey][addrLen][address ascii]([chainCode])` |
| `E0 04 p1 p2` | SignTransaction in chunks: first chunk = path + tx bytes; `p1` `0x00` first / `0x01` next, `| 0x80` more to come | `90 00` per chunk; after the last, the signature (DER for secp256k1) |
| anything else | | `6D 00` (instruction not supported) |

The signed bytes are the transaction as the dapp encoded it (`SigningPubKey`
included, no `TxnSignature`); the app signs `"STX\0"` + those bytes, which is
what `ripple-keypairs` `sign()` does with that prefix.

User refusal on a real device is status `69 85` (conditions of use not
satisfied); a locked device `55 15`; the app not open `6E 01` / `6D 00` /
`6E 00` depending on firmware. These map naturally to `rejectNext()` and to
options for testing error screens.

DMK reports `requiredUserInteraction: "sign-transaction"` (and
`"verify-address"` when displaying an address) while waiting for the
device, so a dapp's "confirm on your Ledger" UI shows up in tests too.

## Open points for the implementation

- **Accounts and derivation paths.** A real device derives every account
  from its seed (`44'/144'/<index>'/0/0`); dapps list several indexes (Soil
  asks for a range). Options: take a BIP39 mnemonic as the secret and derive
  each path (`Wallet.fromMnemonic(..., { derivationPath })`); or map index 0 to
  the configured account and derive the others deterministically.
- **The app not open / OpenApp.** Opening an app re-enumerates the USB
  device (a disconnect and a new device). Default: the XRP app is open. An
  option could start on the dashboard to test the dapp's prompt.
- **Bluetooth** (`navigator.bluetooth`, DMK's web-ble transport): out of
  scope at first; USB covers the signing logic.
- **ed25519 accounts**: answer `p2 = 0x80` with an ed25519 key.

The PoC script lived in the session's scratch space; this note is what it established.
