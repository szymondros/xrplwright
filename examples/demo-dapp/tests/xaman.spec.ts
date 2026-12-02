import { Wallet, xrpToDrops } from 'xrpl';
import { SECP256K1 } from 'xrplwright';

import { expect, xamanTest as test } from '../fixtures';

// The same scenarios through Xaman: sign-in, then payloads the user signs.
test('connects with Xaman and signs the sign-in challenge', async ({ dapp, wallet }) => {
  await dapp.connect('Xaman');

  await expect(dapp.account()).toHaveText(`Connected: ${wallet.address}`);
  const signIn = await wallet.waitForRequest((r) => r.command === 'payload' && r.data.txjson?.TransactionType === 'SignIn');
  const memo = signIn.data.txjson!.Memos[0].Memo.MemoData;
  expect(Buffer.from(memo, 'hex').toString('utf8')).toBe(`Sign in to Demo dapp: ${wallet.address}`);
});

test('a declined Xaman sign-in leaves the user signed out', async ({ dapp, wallet }) => {
  wallet.rejectNext(); // the sign-in popup
  await dapp.connect('Xaman');

  await expect(dapp.account()).toHaveText('Connection rejected');
});

test('a rejected challenge leaves the user signed out', async ({ dapp, wallet }) => {
  wallet.approveNext(); // the sign-in
  wallet.rejectNext(); //  the SignIn payload
  await dapp.connect('Xaman');

  await expect(dapp.account()).toHaveText('Signature rejected');
});

test.describe('on Testnet', { tag: '@testnet' }, () => {
  test.use({ fundWallet: true });

  test('pays 1.5 XRP through Xaman', async ({ dapp, wallet, ledger }) => {
    const recipient = Wallet.generate(SECP256K1);
    await ledger.fund(recipient);
    const before = await ledger.xrpBalance(recipient.classicAddress);

    await dapp.connect('Xaman');
    await dapp.pay(recipient.classicAddress, '1.5');

    await expect(dapp.payment()).toHaveText(/^Paid: [0-9A-F]{64}$/, { timeout: 60_000 });
    const payment = await wallet.waitForRequest((r) => r.command === 'payload' && r.data.txjson?.TransactionType === 'Payment');
    expect(payment.data.txjson).toMatchObject({ Destination: recipient.classicAddress, Amount: xrpToDrops('1.5') });
    expect(await ledger.xrpBalance(recipient.classicAddress)).toBeCloseTo(before + 1.5, 6);
  });
});
