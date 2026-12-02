/**
 * A Ledger device running the XRP app, as dapps reach it over WebHID with
 * `@ledgerhq/hw-transport-webhid` + `@ledgerhq/hw-app-xrp`, or with the Device
 * Management Kit + `@ledgerhq/device-signer-kit-xrp` (see docs/design/ledger.md).
 */

export type LedgerCommand = 'getAddress' | 'signTransaction' | 'getAppConfiguration' | 'openApp';

export interface LedgerRequest {
  command: LedgerCommand;
  data: {
    /** BIP44 path, e.g. `44'/144'/0'/0/0`. */
    path?: string;
    curve?: 'secp256k1' | 'ed25519';
    /** `getAddress`: the dapp asked the user to check the address on the device. */
    display?: boolean;
    /** `signTransaction`: the transaction as signed (hex, and decoded when it decodes). */
    hex?: string;
    tx?: Record<string, any>;
    /** `openApp`: the app the dapp asked to open. */
    app?: string;
  };
}

export type LedgerModel = 'nanoS' | 'nanoSP' | 'nanoX' | 'stax' | 'flex';

/** USB product IDs: the model is the high byte; the low byte is set while an app runs. */
export const MODELS: Record<LedgerModel, { productId: number; productName: string; targetId: number }> = {
  nanoS: { productId: 0x1011, productName: 'Nano S', targetId: 0x31100004 },
  nanoSP: { productId: 0x5011, productName: 'Nano S Plus', targetId: 0x33100004 },
  nanoX: { productId: 0x4011, productName: 'Nano X', targetId: 0x33000004 },
  stax: { productId: 0x6011, productName: 'Ledger Stax', targetId: 0x33200004 },
  flex: { productId: 0x7011, productName: 'Ledger Flex', targetId: 0x33300004 },
};

/** Status words the device ends each response with. */
export const SW = {
  OK: 0x9000,
  /** The user refused on the device. */
  DENIED: 0x6985,
  /** The user refused to open the app. */
  OPEN_APP_DENIED: 0x5501,
  LOCKED: 0x5515,
  APP_NOT_FOUND: 0x6807,
  /** A command for an app that is not open (on the dashboard). */
  APP_NOT_OPEN: 0x6e01,
  INS_NOT_SUPPORTED: 0x6d00,
  CLA_NOT_SUPPORTED: 0x6e00,
  WRONG_DATA: 0x6a80,
} as const;

export const XRP_APP = { name: 'XRP', version: '2.4.2' };
export const DASHBOARD = { name: 'BOLOS', version: '2.4.1' };
