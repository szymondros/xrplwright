import { createHash } from 'node:crypto';
import { sign } from 'ripple-keypairs';
import { encode, encodeForSigning, type Transaction, type Wallet } from 'xrpl';

/**
 * Xaman's `SignIn` pseudo-transaction (proof that the user holds the key).
 *
 * `ripple-binary-codec` does not know `SignIn`; Xumm's codec fork
 * (`xrpl-binary-codec-prerelease`, used by `verify-xrpl-signature`) defines it as
 * TransactionType 999. So the transaction is encoded as an AccountSet, then
 * its TransactionType field is rewritten to 999 before signing, giving a
 * blob that backends verify like the real Xaman's.
 */
const ACCOUNT_SET_FIELD = '120003'; // TransactionType (UInt16, field 2) = 3
const SIGN_IN_FIELD = '1203E7'; //      TransactionType = 999
const SIGNING_PREFIX = '53545800'; //   "STX\0", which encodeForSigning puts first
const TX_ID_PREFIX = '54584E00'; //     "TXN\0"

export function signSignIn(account: Wallet, fields: Record<string, unknown> = {}): { hex: string; txid: string } {
  const { TxnSignature: _ignored, ...rest } = fields;
  // Extra fields (e.g. Memos) are encoded as they are; the codec does not check them against AccountSet.
  const tx = { ...rest, TransactionType: 'AccountSet', Account: account.classicAddress, SigningPubKey: account.publicKey } as Transaction;

  const signing = asSignIn(encodeForSigning(tx), SIGNING_PREFIX.length);
  const hex = asSignIn(encode({ ...tx, TxnSignature: sign(signing, account.privateKey) } as Transaction), 0);
  const txid = createHash('sha512').update(Buffer.from(TX_ID_PREFIX + hex, 'hex')).digest().subarray(0, 32);
  return { hex, txid: txid.toString('hex').toUpperCase() };
}

/** The TransactionType field comes first (lowest type and field code), right after any prefix. */
function asSignIn(hex: string, at: number): string {
  const upper = hex.toUpperCase();
  if (upper.slice(at, at + ACCOUNT_SET_FIELD.length) !== ACCOUNT_SET_FIELD) {
    throw new Error('xrplwright: unexpected SignIn encoding');
  }
  return upper.slice(0, at) + SIGN_IN_FIELD + upper.slice(at + ACCOUNT_SET_FIELD.length);
}
