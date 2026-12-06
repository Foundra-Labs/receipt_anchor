import { readFileSync } from 'node:fs';
import { address } from '@solana/kit';
import { decodeReceiptAccount, verifyReceiptAnchor } from './client.mjs';
import { connectReceiptRpc, readAnchorAccount } from './rpc.mjs';

try {
  const args = process.argv.slice(2);
  if (args.length < 4 || args.length > 5) {
    throw new Error('Usage: node verify.mjs program-address receipt-address publisher-address receipt.json [local-rpc-url]');
  }
  const [program, receipt, publisher] = args.slice(0, 3).map(address);
  const bytes = readFileSync(args[3]);
  const { rpc, cluster } = await connectReceiptRpc(args[4]);
  const account = await readAnchorAccount(rpc, receipt, 'finalized');
  if (!account) throw new Error('Receipt account was not found at finalized commitment.');
  if (!verifyReceiptAnchor(account, program, publisher, bytes)) {
    throw new Error('The finalized account does not match the expected program, publisher, and receipt bytes.');
  }
  console.log(JSON.stringify({ cluster, program, receipt, ...decodeReceiptAccount(account.data) }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
