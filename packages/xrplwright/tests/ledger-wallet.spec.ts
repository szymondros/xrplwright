import type { Page } from '@playwright/test';
import { decode, verifySignature, Wallet, xrpToDrops } from 'xrpl';

import { expect, ledgerPath, SECP256K1, walletTest } from '../src/index.js';
import { openDemoDapp } from './demo-dapp.js';

const test = walletTest('ledger');
const PATH0 = ledgerPath(0);
// A transaction that needs no ledger to sign: Sequence, Fee and LastLedgerSequence are set.
const offlinePayment = { TransactionType: 'Payment', Destination: 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe', Amount: '1000', Fee: '12', Sequence: 1, LastLedgerSequence: 99_999_999 };

/** The same calls through either Ledger stack. */
const stacks = {
  classic: {
    sdk: 'ledger-classic' as const,
    connect: (page: Page) => page.evaluate(() => (window as any).ledgerClassic.connect()),
    address: (page: Page, path: string, display = false) =>
      page.evaluate(([p, d]) => (window as any).ledgerClassic.getAddress(p, d), [path, display] as const),
    sign: (page: Page, path: string, tx: object) => page.evaluate(([p, t]) => (window as any).ledgerClassic.sign(p, t), [path, tx] as const),
    failure: (page: Page, call: 'sign' | 'address', path: string, tx?: object) =>
      page.evaluate(
        ([c, p, t]) => {
          const l = (window as any).ledgerClassic;
          return l.statusOf(c === 'sign' ? l.sign(p, t) : l.getAddress(p, true));
        },
        [call, path, tx] as const,
      ),
  },
  dmk: {
    sdk: 'ledger-dmk' as const,
    connect: (page: Page) => page.evaluate(() => (window as any).ledgerDmk.connect()),
    address: (page: Page, path: string, display = false) =>
      page.evaluate(([p, d]) => (window as any).ledgerDmk.getAddress(p, { checkOnDevice: d }), [path, display] as const),
    sign: (page: Page, path: string, tx: object) => page.evaluate(([p, t]) => (window as any).ledgerDmk.sign(p, t), [path, tx] as const),
    failure: (page: Page, call: 'sign' | 'address', path: string, tx?: object) =>
      page.evaluate(
        ([c, p, t]) => {
          const l = (window as any).ledgerDmk;
          return l.errorOf(c === 'sign' ? l.sign(p, t) : l.getAddress(p, { checkOnDevice: true }));
        },
        [call, path, tx] as const,
      ),
  },
};

for (const [name, stack] of Object.entries(stacks)) {
  test.describe(`LedgerWallet with the ${name} Ledger stack`, () => {
    test('index 0 is the wallet, and a transaction is signed so that it verifies', async ({ page, wallet }) => {
      await openDemoDapp(page, stack.sdk);
      await stack.connect(page);

      const { address, publicKey } = await stack.address(page, PATH0);
      expect(address).toBe(wallet.address);
      expect(publicKey.toUpperCase()).toBe(wallet.account.publicKey);

      const blob = await stack.sign(page, PATH0, { ...offlinePayment, Account: address, SigningPubKey: publicKey.toUpperCase() });
      expect(verifySignature(blob)).toBe(true);
      expect(decode(blob)).toMatchObject({ ...offlinePayment, Account: wallet.address });

      const request = await wallet.waitForRequest((r) => r.command === 'signTransaction');
      expect(request.data).toMatchObject({ path: PATH0, curve: 'secp256k1', tx: { TransactionType: 'Payment' } });
    });

    test('other indexes are other accounts, the same on every call', async ({ page, wallet }) => {
      await openDemoDapp(page, stack.sdk);
      await stack.connect(page);

      const first = await stack.address(page, ledgerPath(1));
      const again = await stack.address(page, ledgerPath(1));
      expect(first.address).not.toBe(wallet.address);
      expect(again.address).toBe(first.address);
      expect(first.address).toBe(wallet.accountAt(1).classicAddress);

      const blob = await stack.sign(page, ledgerPath(1), { ...offlinePayment, Account: first.address, SigningPubKey: first.publicKey.toUpperCase() });
      expect(verifySignature(blob)).toBe(true);
    });

    test('a refusal on the device is status 0x6985', async ({ page, wallet }) => {
      await openDemoDapp(page, stack.sdk);
      await stack.connect(page);
      const { publicKey } = await stack.address(page, PATH0);

      wallet.rejectNext();
      const failure = await stack.failure(page, 'sign', PATH0, { ...offlinePayment, Account: wallet.address, SigningPubKey: publicKey.toUpperCase() });

      expect(String(failure)).toMatch(name === 'classic' ? /^27013$/ : /6985|denied|refused|rejected/i); // 27013 = 0x6985
    });

    test('a transaction too long for one APDU is signed in chunks', async ({ page, wallet }) => {
      await openDemoDapp(page, stack.sdk);
      await stack.connect(page);
      const { publicKey } = await stack.address(page, PATH0);
      const memo = Buffer.from('x'.repeat(400)).toString('hex').toUpperCase();

      const blob = await stack.sign(page, PATH0, {
        ...offlinePayment,
        Account: wallet.address,
        SigningPubKey: publicKey.toUpperCase(),
        Memos: [{ Memo: { MemoData: memo } }],
      });

      expect(verifySignature(blob)).toBe(true);
      expect((decode(blob) as any).Memos[0].Memo.MemoData).toBe(memo);
    });
  });
}

test.describe('LedgerWallet with a recovery phrase', () => {
  // The BIP39 test vector: a Ledger with this phrase has these XRPL accounts.
  test.use({ walletSeed: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about' });

  test('derives every index like a real Ledger', async ({ page, wallet }) => {
    await openDemoDapp(page, 'ledger-classic');
    await stacks.classic.connect(page);

    expect(wallet.address).toBe('rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3');
    expect((await stacks.classic.address(page, ledgerPath(0))).address).toBe('rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3');
    expect((await stacks.classic.address(page, ledgerPath(1))).address).toBe('rNAB7uPziNwZAkdzyeo6xRA9pKTsJxZ6td');
  });
});

test.describe('LedgerWallet device states (Device Management Kit)', () => {
  test('the XRP app closed: the dapp opens it, the user confirms, then it answers', async ({ page, wallet }) => {
    wallet.appOpen = false;
    await openDemoDapp(page, 'ledger-dmk');
    await stacks.dmk.connect(page);

    const { address } = await stacks.dmk.address(page, PATH0);

    expect(address).toBe(wallet.address);
    expect(wallet.appOpen).toBe(true);
    expect(wallet.requests.map((r) => r.command)).toContain('openApp');
    expect(await page.evaluate(() => (window as any).ledgerDmk.interactions)).toContain('confirm-open-app');
  });

  test('the XRP app closed and the user refuses to open it: the call fails', async ({ page, wallet }) => {
    wallet.appOpen = false;
    wallet.rejectNext();
    await openDemoDapp(page, 'ledger-dmk');
    await stacks.dmk.connect(page);

    const failure = await page.evaluate((p) => (window as any).ledgerDmk.errorOf((window as any).ledgerDmk.getAddress(p)), PATH0);

    expect(failure).not.toBeNull();
    expect(wallet.appOpen).toBe(false);
  });

  test('a locked device: the dapp asks to unlock, and continues once unlocked', async ({ page, wallet }) => {
    await openDemoDapp(page, 'ledger-dmk');
    await stacks.dmk.connect(page);
    wallet.locked = true;

    const pending = stacks.dmk.address(page, PATH0);
    await expect.poll(() => page.evaluate(() => (window as any).ledgerDmk.interactions)).toContain('unlock-device');
    wallet.locked = false;

    expect((await pending).address).toBe(wallet.address);
  });

  test('the model the page sees', async ({ page, wallet }) => {
    wallet.model = 'flex';
    await openDemoDapp(page, 'ledger-dmk');
    expect(await stacks.dmk.connect(page)).toBe('flex');
  });
});

test.describe('on Testnet', { tag: '@testnet' }, () => {
  test.use({ fundWallet: true });

  test('a dapp autofills, the Ledger signs, the payment is validated', async ({ page, wallet, ledger }) => {
    const destination = Wallet.generate(SECP256K1);
    await ledger.fund(destination);
    const before = await ledger.xrpBalance(destination.classicAddress);

    await openDemoDapp(page, 'ledger-dmk');
    await stacks.dmk.connect(page);
    const { publicKey } = await stacks.dmk.address(page, PATH0);
    const client = await ledger.connect();
    const prepared = await client.autofill({
      TransactionType: 'Payment',
      Account: wallet.address,
      Destination: destination.classicAddress,
      Amount: xrpToDrops('1.5'),
      SigningPubKey: publicKey.toUpperCase(),
    } as any);

    const blob = await stacks.dmk.sign(page, PATH0, prepared);
    await ledger.submitAndWait(blob);

    expect(await ledger.xrpBalance(destination.classicAddress)).toBeCloseTo(before + 1.5, 6);
  });
});
