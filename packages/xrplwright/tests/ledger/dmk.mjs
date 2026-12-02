// A dapp's Ledger code with the Device Management Kit, as Soil uses it.
// Bundled for the browser by tests/demo-dapp.ts; exposes window.ledgerDmk.
import { DeviceActionStatus, DeviceManagementKitBuilder } from '@ledgerhq/device-management-kit';
import { SignerXrpBuilder } from '@ledgerhq/device-signer-kit-xrp';
import { webHidIdentifier, webHidTransportFactory } from '@ledgerhq/device-transport-kit-web-hid';
import { encode } from 'ripple-binary-codec';
import { firstValueFrom } from 'rxjs';

const hexToBytes = (hex) => Uint8Array.from(hex.match(/.{2}/g) ?? [], (b) => parseInt(b, 16));
const bytesToHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();

let dmk = null;
let signer = null;
/** Every user interaction the device actions asked for, e.g. "sign-transaction". */
const interactions = [];

function run(action) {
  return new Promise((resolve, reject) => {
    action.observable.subscribe({
      next: (state) => {
        if (state.status === DeviceActionStatus.Pending) {
          const interaction = state.intermediateValue?.requiredUserInteraction;
          if (interaction && interaction !== 'none' && interactions.at(-1) !== interaction) interactions.push(interaction);
        } else if (state.status === DeviceActionStatus.Completed) resolve(state.output);
        else if (state.status === DeviceActionStatus.Error) reject(state.error);
        else if (state.status === DeviceActionStatus.Stopped) reject(new Error('stopped'));
      },
      error: reject,
    });
  });
}

window.ledgerDmk = {
  interactions,
  async connect() {
    dmk = new DeviceManagementKitBuilder().addTransport(webHidTransportFactory).build();
    const device = await firstValueFrom(dmk.startDiscovering({ transport: webHidIdentifier }));
    const sessionId = await dmk.connect({ device });
    signer = new SignerXrpBuilder({ dmk, sessionId }).build();
    return device.deviceModel.model;
  },
  getAddress(path, options = {}) {
    return run(signer.getAddress(path, options));
  },
  async sign(path, txJson) {
    const signature = await run(signer.signTransaction(path, hexToBytes(encode(txJson))));
    return encode({ ...txJson, TxnSignature: bytesToHex(signature) });
  },
  /** The error of a failed call, as text. */
  async errorOf(promise) {
    try {
      await promise;
      return null;
    } catch (e) {
      return JSON.stringify({ tag: e?._tag, message: e?.message, code: e?.errorCode ?? e?.originalError?.errorCode });
    }
  },
};
