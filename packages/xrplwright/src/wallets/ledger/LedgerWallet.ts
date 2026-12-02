import { createHash } from 'node:crypto';
import type { Page } from '@playwright/test';
import { sign } from 'ripple-keypairs';
import { decode, Wallet, type ECDSA } from 'xrpl';

import { BaseWallet, ED25519, SECP256K1, type WalletOptions } from '../BaseWallet.js';
import { isMnemonic, LEDGER_PATH, ledgerPath, walletFromMnemonic } from '../secret.js';
import { HidFraming } from './hid.js';
import { ledgerInpage } from './inpage.js';
import { DASHBOARD, MODELS, SW, XRP_APP, type LedgerModel, type LedgerRequest } from './protocol.js';

const BINDING = '__xrplwrightLedger';
const SIGNING_PREFIX = '53545800'; // "STX\0": the XRP app signs it + the transaction
/** `DEBUG=xrplwright:ledger` logs every APDU and status word. */
const debug = /xrplwright:(ledger|\*)|^\*$/.test(process.env.DEBUG ?? '');

type Curve = 'secp256k1' | 'ed25519';

/**
 * Stands in for a Ledger device running the XRP app, connected over USB
 * (WebHID). The dapp keeps its Ledger libraries, either
 * `@ledgerhq/hw-transport-webhid` + `@ledgerhq/hw-app-xrp` or the Device
 * Management Kit + `@ledgerhq/device-signer-kit-xrp`; this answers their APDUs
 * and signs with a real key.
 *
 * Accounts: the path `44'/144'/0'/0/0` is the wallet's account (`walletSeed`, or
 * a fresh one). Other paths are derived from it deterministically, or, when
 * the secret is a BIP39 mnemonic, exactly as a Ledger with that recovery
 * phrase derives them.
 *
 * Requests are logged as `getAddress`, `signTransaction` (with the decoded
 * `tx`), `getAppConfiguration` and `openApp`.
 */
export class LedgerWallet extends BaseWallet<LedgerRequest> {
  readonly name = 'ledger';

  /** The device model the page sees. Set it before the dapp lists devices. */
  model: LedgerModel = 'nanoX';
  /** A locked device (PIN not entered) answers every command with 0x5515. */
  locked = false;
  /** Whether the XRP app is open; when false the device is on its dashboard until the dapp opens the app. */
  appOpen = true;

  private readonly mnemonic?: string;
  private readonly framing = new HidFraming();
  private readonly keys = new Map<string, Wallet>();
  private granted = false;
  private signing: { path: string; curve: Curve; chunks: Buffer[] } | null = null;

  constructor(options: WalletOptions) {
    super(options);
    if (options.seed && isMnemonic(options.seed)) this.mnemonic = options.seed;
  }

  async install(page: Page): Promise<void> {
    await page.exposeFunction(BINDING, (op: string, bytes?: number[]) => this.binding(op, bytes));
    await page.addInitScript(ledgerInpage, BINDING);
  }

  /** The account at a BIP44 index (`44'/144'/<index>'/0/0`) or path, as the device derives it. */
  accountAt(indexOrPath: number | string = 0, curve: Curve = 'secp256k1'): Wallet {
    const path = typeof indexOrPath === 'number' ? ledgerPath(indexOrPath) : indexOrPath.replace(/^m\//, '');
    const key = `${curve}:${path}`;
    let wallet = this.keys.get(key);
    if (!wallet) {
      wallet = this.derive(path, curve);
      this.keys.set(key, wallet);
    }
    return wallet;
  }

  private derive(path: string, curve: Curve): Wallet {
    const accountCurve: Curve = this.account.publicKey.startsWith('ED') ? 'ed25519' : 'secp256k1';
    if (path === LEDGER_PATH && curve === accountCurve) return this.account;
    if (this.mnemonic && curve === 'secp256k1') return walletFromMnemonic(this.mnemonic, path);
    // Not a Ledger derivation, but stable: the same secret always gives the same accounts.
    const entropy = createHash('sha512').update(`xrplwright/ledger/${this.account.privateKey}/${curve}/${path}`).digest();
    return Wallet.fromEntropy(entropy.subarray(0, 16), { algorithm: (curve === 'ed25519' ? ED25519 : SECP256K1) as ECDSA });
  }

  // --- the page's binding --------------------------------------------------

  private binding(op: string, bytes?: number[]) {
    if (op === 'info') {
      const { productId, productName } = MODELS[this.model];
      return { productId, productName, granted: this.granted };
    }
    if (op === 'grant') {
      this.granted = true;
      return true;
    }
    if (op === 'report' && bytes) {
      const message = this.framing.receive(Uint8Array.from(bytes));
      if (!message) return [];
      const response = this.apdu(message.apdu);
      if (debug) {
        const sw = response.subarray(-2).toString('hex');
        console.log(`[xrplwright:ledger] ${message.apdu.toString('hex')} -> ${response.subarray(0, -2).toString('hex')} ${sw}`);
      }
      return this.framing.frame(message.channel, response);
    }
    throw new Error(`xrplwright: unknown Ledger binding call ${op}`);
  }

  // --- the device ----------------------------------------------------------

  /** Answer one APDU: response data followed by the status word. */
  private apdu(apdu: Buffer): Buffer {
    if (apdu.length < 4) return status(SW.WRONG_DATA);
    const [cla, ins, p1, p2] = apdu;
    const data = apdu.length > 5 ? apdu.subarray(5, 5 + apdu[4]) : Buffer.alloc(0);

    if (this.locked) return status(SW.LOCKED);

    // OS commands
    if (cla === 0xb0 && ins === 0x01) return this.appAndVersion();
    if (cla === 0xe0 && ins === 0xd8) return this.openApp(data.toString('ascii'));
    if (cla === 0xb0 && ins === 0xa7) {
      this.appOpen = false; // CloseApp: back to the dashboard
      return status(SW.OK);
    }

    if (cla !== 0xe0) return status(SW.CLA_NOT_SUPPORTED);
    if (!this.appOpen) return ins === 0x01 ? this.osVersion() : status(SW.APP_NOT_OPEN);

    // XRP app commands
    switch (ins) {
      case 0x02:
        return this.getAddress(data, p1, p2);
      case 0x04:
        return this.signChunk(data, p1, p2);
      case 0x06:
        return this.appConfiguration();
      default:
        return status(SW.INS_NOT_SUPPORTED);
    }
  }

  private appAndVersion(): Buffer {
    const { name, version } = this.appOpen ? XRP_APP : DASHBOARD;
    const nameBytes = Buffer.from(name, 'ascii');
    const versionBytes = Buffer.from(version, 'ascii');
    return status(
      SW.OK,
      Buffer.concat([Buffer.from([0x01, nameBytes.length]), nameBytes, Buffer.from([versionBytes.length]), versionBytes, Buffer.from([0x01, 0x00])]),
    );
  }

  /**
   * GetOsVersion, answered on the dashboard only (in an app, E0 01 belongs to
   * the app): an onboarded device with its PIN entered.
   */
  private osVersion(): Buffer {
    const lv = (value: string | Buffer) => {
      const bytes = typeof value === 'string' ? Buffer.from(value, 'ascii') : value;
      return Buffer.concat([Buffer.from([bytes.length]), bytes]);
    };
    const targetId = Buffer.alloc(4);
    targetId.writeUInt32BE(MODELS[this.model].targetId);
    // Byte 0: PIN validated, MCU serial, certificate, secure connection, onboarded, signed MCU code.
    // Byte 2: 24 words. Byte 3: onboarding state 11 (device is ready).
    const seFlags = Buffer.from([0xee, 0x00, 0x00, 0x0b]);
    return status(
      SW.OK,
      Buffer.concat([
        targetId,
        lv(DASHBOARD.version),
        lv(seFlags),
        lv('2.61'), //       MCU SEPH version
        lv('1.16'), //       MCU bootloader version
        lv(Buffer.from([0x00])), // hardware version
        lv(Buffer.from([0x00])), // language
        lv(Buffer.from([0x00])), // recover state
      ]),
    );
  }

  private openApp(app: string): Buffer {
    if (app !== XRP_APP.name) return status(SW.APP_NOT_FOUND);
    if (this.appOpen) return status(SW.OK);
    if (this.receive({ command: 'openApp', data: { app } }, { prompt: true }) === 'reject') {
      return status(SW.OPEN_APP_DENIED);
    }
    this.appOpen = true;
    return status(SW.OK);
  }

  private appConfiguration(): Buffer {
    this.receive({ command: 'getAppConfiguration', data: {} }, { prompt: false });
    const [major, minor, patch] = XRP_APP.version.split('.').map(Number);
    return status(SW.OK, Buffer.from([0x00, major, minor, patch]));
  }

  private getAddress(data: Buffer, p1: number, p2: number): Buffer {
    const parsed = parsePath(data);
    if (!parsed) return status(SW.WRONG_DATA);
    const curve = curveOf(p2);
    const display = p1 === 0x01;
    const decision = this.receive({ command: 'getAddress', data: { path: parsed.path, curve, display } }, { prompt: display });
    if (decision === 'reject') return status(SW.DENIED);

    const wallet = this.accountAt(parsed.path, curve);
    const publicKey = Buffer.from(wallet.publicKey, 'hex');
    const address = Buffer.from(wallet.classicAddress, 'ascii');
    const parts = [Buffer.from([publicKey.length]), publicKey, Buffer.from([address.length]), address];
    if (p2 & 0x01) parts.push(createHash('sha256').update(`chaincode/${wallet.publicKey}`).digest());
    return status(SW.OK, Buffer.concat(parts));
  }

  /** SignTransaction arrives in chunks: the first carries the path, `p1 & 0x80` means more follow. */
  private signChunk(data: Buffer, p1: number, p2: number): Buffer {
    const first = (p1 & 0x01) === 0;
    const more = (p1 & 0x80) !== 0;
    if (first) {
      const parsed = parsePath(data);
      if (!parsed) return status(SW.WRONG_DATA);
      this.signing = { path: parsed.path, curve: curveOf(p2), chunks: [data.subarray(parsed.length)] };
    } else {
      if (!this.signing) return status(SW.WRONG_DATA);
      this.signing.chunks.push(data);
    }
    if (more) return status(SW.OK);

    const { path, curve, chunks } = this.signing!;
    this.signing = null;
    const hex = Buffer.concat(chunks).toString('hex').toUpperCase();
    let tx: Record<string, any> | undefined;
    try {
      tx = decode(hex) as Record<string, any>;
    } catch {
      tx = undefined;
    }
    if (this.receive({ command: 'signTransaction', data: { path, curve, hex, tx } }, { prompt: true }) === 'reject') {
      return status(SW.DENIED);
    }
    const signature = sign(SIGNING_PREFIX + hex, this.accountAt(path, curve).privateKey);
    return status(SW.OK, Buffer.from(signature, 'hex'));
  }
}

function status(sw: number, data: Buffer = Buffer.alloc(0)): Buffer {
  return Buffer.concat([data, Buffer.from([sw >> 8, sw & 0xff])]);
}

const curveOf = (p2: number): Curve => (p2 & 0x80 ? 'ed25519' : 'secp256k1');

/** A path as the XRP app receives it: a count, then 4 bytes per level (hardened = bit 31). */
function parsePath(data: Buffer): { path: string; length: number } | null {
  const count = data[0];
  if (!count || data.length < 1 + count * 4) return null;
  const levels: string[] = [];
  for (let i = 0; i < count; i++) {
    const value = data.readUInt32BE(1 + i * 4);
    levels.push(value >= 0x80000000 ? `${value - 0x80000000}'` : String(value));
  }
  return { path: levels.join('/'), length: 1 + count * 4 };
}
