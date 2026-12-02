import { createRequire } from 'node:module';
import { decode, Wallet, xrpToDrops } from 'xrpl';

import { expect, SECP256K1, walletTest } from '../src/index.js';
import { openDemoDapp } from './demo-dapp.js';

const require = createRequire(import.meta.url);
// What backends use to check a Xaman signature, SignIn included.
const { verifySignature } = require('verify-xrpl-signature') as {
  verifySignature: (hex: string) => { signatureValid: boolean; signedBy: string };
};

const test = walletTest('xaman');
const API_KEY = '6b9e2b9e-0c6e-4a4e-9d3e-2f0a1c5e7d11';

test.describe('XamanWallet against the real xumm SDK', () => {
  test('authorize() signs in through the popup and the account is the wallet', async ({ page, wallet }) => {
    await openDemoDapp(page, 'xaman');

    const result = await page.evaluate(async (key) => {
      const xumm = new (window as any).Xumm(key);
      const state = await xumm.authorize();
      return { me: state.me, account: await xumm.user.account, jwt: state.jwt };
    }, API_KEY);

    expect(result.me.sub).toBe(wallet.address);
    expect(result.account).toBe(wallet.address);
    expect(result.jwt.split('.')).toHaveLength(3);
    const signIn = await wallet.waitForRequest((r) => r.command === 'signin');
    expect(signIn.data.clientId).toBe(API_KEY);
  });

  test('a rejected sign-in: authorize() returns an Error and the SDK emits "error"', async ({ page, wallet }) => {
    await openDemoDapp(page, 'xaman');
    wallet.rejectNext();

    // The xumm wrapper does not throw: authorize() resolves with the Error.
    const result = await page.evaluate(async (key) => {
      const xumm = new (window as any).Xumm(key);
      const emitted = new Promise<string>((resolve) => xumm.on('error', (e: Error) => resolve(e.message)));
      const state = await xumm.authorize();
      return { returned: state instanceof Error ? state.message : null, emitted: await emitted, account: await Promise.race([xumm.user.account, null]) };
    }, API_KEY);

    expect(result.returned).toBe('Sign In rejected');
    expect(result.emitted).toBe('Sign In rejected');
    expect(result.account).toBeFalsy();
  });

  test('a SignIn payload is signed in a way backends verify', async ({ page, wallet }) => {
    await openDemoDapp(page, 'xaman');

    const result = await page.evaluate(async (key) => {
      const xumm = new (window as any).Xumm(key);
      await xumm.authorize();
      const { created, resolved } = await xumm.payload.createAndSubscribe(
        { TransactionType: 'SignIn' },
        (event: any) => ('signed' in event.data ? event.data : undefined),
      );
      const outcome = await resolved;
      return { outcome, payload: await xumm.payload.get(created.uuid) };
    }, API_KEY);

    expect(result.outcome.signed).toBe(true);
    expect(result.payload.meta).toMatchObject({ resolved: true, signed: true });
    expect(result.payload.response.account).toBe(wallet.address);
    expect(verifySignature(result.payload.response.hex)).toMatchObject({ signatureValid: true, signedBy: wallet.address });
    const request = await wallet.waitForRequest((r) => r.command === 'payload');
    expect(request.data.txjson).toEqual({ TransactionType: 'SignIn' });
  });

  test('a rejected payload resolves with signed: false; sign-in consumes its own decision', async ({ page, wallet }) => {
    await openDemoDapp(page, 'xaman');
    wallet.approveNext(); // the sign-in
    wallet.rejectNext(); //  the payload

    const result = await page.evaluate(async (key) => {
      const xumm = new (window as any).Xumm(key);
      await xumm.authorize();
      const { created, resolved } = await xumm.payload.createAndSubscribe(
        { TransactionType: 'SignIn' },
        (event: any) => ('signed' in event.data ? event.data : undefined),
      );
      return { outcome: await resolved, payload: await xumm.payload.get(created.uuid) };
    }, API_KEY);

    expect(result.outcome.signed).toBe(false);
    expect(result.payload.meta).toMatchObject({ resolved: true, signed: false });
    expect(result.payload.response.hex).toBeNull();
  });

  test('a remembered session signs in again without the popup', async ({ page, wallet }) => {
    await openDemoDapp(page, 'xaman');
    await page.evaluate(async (key) => new (window as any).Xumm(key).authorize(), API_KEY);
    expect(wallet.requests.filter((r) => r.command === 'signin')).toHaveLength(1);

    await page.reload();
    const account = await page.evaluate(async (key) => {
      const xumm = new (window as any).Xumm(key);
      await new Promise((resolve) => xumm.on('success', resolve));
      return xumm.user.account;
    }, API_KEY);

    expect(account).toBe(wallet.address);
    expect(wallet.requests.filter((r) => r.command === 'signin')).toHaveLength(1);
  });

  test.describe('on Testnet', { tag: '@testnet' }, () => {
    test.use({ fundWallet: true });

    test('a Payment payload is signed and submitted, as Xaman does by default', async ({ page, wallet, ledger }) => {
      const destination = Wallet.generate(SECP256K1);
      await ledger.fund(destination);
      const before = await ledger.xrpBalance(destination.classicAddress);

      await openDemoDapp(page, 'xaman');
      const payload = await page.evaluate(
        async ({ key, tx }) => {
          const xumm = new (window as any).Xumm(key);
          await xumm.authorize();
          const { created, resolved } = await xumm.payload.createAndSubscribe(tx, (event: any) =>
            'signed' in event.data ? event.data : undefined,
          );
          await resolved;
          return xumm.payload.get(created.uuid);
        },
        { key: API_KEY, tx: { TransactionType: 'Payment', Destination: destination.classicAddress, Amount: xrpToDrops('1.5') } },
      );

      expect(payload.meta).toMatchObject({ signed: true, submit: true });
      expect(payload.response.dispatched_result).toBe('tesSUCCESS');
      expect(decode(payload.response.hex)).toMatchObject({ TransactionType: 'Payment', Account: wallet.address });
      expect(await ledger.xrpBalance(destination.classicAddress)).toBeCloseTo(before + 1.5, 6);
      expect(await wallet.payloadResult(payload.meta.uuid)).toMatchObject({ signed: true, dispatchedResult: 'tesSUCCESS' });
    });

    test('with submit: false the payload is signed but not submitted', async ({ page, wallet, ledger }) => {
      const before = await ledger.xrpBalance(wallet.address);

      await openDemoDapp(page, 'xaman');
      const payload = await page.evaluate(async (key) => {
        const xumm = new (window as any).Xumm(key);
        await xumm.authorize();
        const { created, resolved } = await xumm.payload.createAndSubscribe(
          {
            txjson: { TransactionType: 'Payment', Destination: 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe', Amount: '1000000' },
            options: { submit: false },
          },
          (event: any) => ('signed' in event.data ? event.data : undefined),
        );
        await resolved;
        return xumm.payload.get(created.uuid);
      }, API_KEY);

      expect(payload.meta).toMatchObject({ signed: true, submit: false });
      expect(payload.response.dispatched_result).toBeNull();
      expect(verifySignature(payload.response.hex)).toMatchObject({ signatureValid: true, signedBy: wallet.address });
      expect(await ledger.xrpBalance(wallet.address)).toBe(before);
    });
  });
});
