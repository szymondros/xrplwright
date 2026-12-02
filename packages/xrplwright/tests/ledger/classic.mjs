// A dapp's Ledger code with the classic stack: hw-transport-webhid + hw-app-xrp.
// Bundled for the browser by tests/demo-dapp.ts; exposes window.ledgerClassic.
import TransportWebHID from '@ledgerhq/hw-transport-webhid';
import Xrp from '@ledgerhq/hw-app-xrp';
import { encode } from 'ripple-binary-codec';

let xrp = null;

window.ledgerClassic = {
  async connect() {
    xrp = new Xrp(await TransportWebHID.create());
    return true;
  },
  getAddress(path, display = false) {
    return xrp.getAddress(path, display);
  },
  getAppConfiguration() {
    return xrp.getAppConfiguration();
  },
  /** Signs txJson (Account and SigningPubKey set by the caller) and returns the signed blob. */
  async sign(path, txJson) {
    const signature = await xrp.signTransaction(path, encode(txJson));
    return encode({ ...txJson, TxnSignature: signature.toUpperCase() });
  },
  /** The status code of a failed call, e.g. 0x6985 when refused on the device. */
  async statusOf(promise) {
    try {
      await promise;
      return null;
    } catch (e) {
      return e.statusCode ?? String(e);
    }
  },
};
