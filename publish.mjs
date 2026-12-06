import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { getCreateAccountInstruction } from '@solana-program/system';
import {
  address, appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createSolanaRpc,
  createTransactionMessage, getBase64EncodedWireTransaction, pipe, setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
} from '@solana/kit';
import {
  decodeReceiptAccount, publishReceiptInstruction, RECEIPT_ACCOUNT_SIZE, verifyReceiptAnchor,
} from './client.mjs';

const DEVNET_RPC = 'https://api.devnet.solana.com';
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

function loadSigner(file) {
  const bytes = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(bytes) || bytes.length !== 64 || !bytes.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    throw new Error('Use a 64-byte Solana CLI keypair file.');
  }
  return createKeyPairSignerFromBytes(Uint8Array.from(bytes));
}

async function readAnchor(rpc, receipt, commitment) {
  const { value } = await rpc.getAccountInfo(receipt, { encoding: 'base64', commitment }).send();
  if (!value) return null;
  return { exists: true, programAddress: value.owner, executable: value.executable, data: Buffer.from(value.data[0], 'base64') };
}

async function waitForFinality(rpc, signature) {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    const { value: [status] } = await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send();
    if (status?.err) throw new Error('Receipt transaction failed: ' + JSON.stringify(status.err));
    if (status?.confirmationStatus === 'finalized') return;
    await delay(850);
  }
  throw new Error('Finality is pending. Run the command again with the same receipt account.');
}

async function waitForFinalizedAnchor(rpc, receipt) {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    const account = await readAnchor(rpc, receipt, 'finalized');
    if (account) return account;
    await delay(850);
  }
  throw new Error('The receipt account has not finalized. Run the command again with the same receipt account.');
}

try {
  const [programId, publisherFile, receiptFile, artifactFile, endpoint = DEVNET_RPC] = process.argv.slice(2);
  if (!artifactFile || process.argv.length > 7) {
    throw new Error('Usage: node publish.mjs program-address publisher-key.json receipt-key.json receipt.json [local-rpc-url]');
  }
  const url = new URL(endpoint);
  const devnet = url.href === DEVNET_RPC + '/';
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) &&
    url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
  if (!devnet && !local) throw new Error('Use the Solana devnet endpoint or a loopback test validator.');
  const rpc = createSolanaRpc(url.href);
  const genesis = await rpc.getGenesisHash().send();
  if (devnet && genesis !== DEVNET_GENESIS) throw new Error('The RPC did not identify as Solana devnet.');

  const programAddress = address(programId);
  const [publisher, receipt] = await Promise.all([loadSigner(publisherFile), loadSigner(receiptFile)]);
  const bytes = readFileSync(artifactFile);
  const { value: program } = await rpc.getAccountInfo(programAddress, { commitment: 'confirmed', encoding: 'base64' }).send();
  if (!program?.executable) throw new Error('The Receipt Anchor program must be deployed first.');

  let signature;
  const pending = await readAnchor(rpc, receipt.address, 'confirmed');
  if (pending) {
    if (!verifyReceiptAnchor(pending, programAddress, publisher.address, bytes)) {
      throw new Error('The existing receipt account does not match the expected publisher and receipt bytes.');
    }
  } else {
    const space = BigInt(RECEIPT_ACCOUNT_SIZE);
    const rent = await rpc.getMinimumBalanceForRentExemption(space).send();
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
    const transaction = await pipe(
      createTransactionMessage({ version: 0 }),
      message => setTransactionMessageFeePayerSigner(publisher, message),
      message => setTransactionMessageLifetimeUsingBlockhash(blockhash, message),
      message => appendTransactionMessageInstructions([
        getCreateAccountInstruction({ payer: publisher, newAccount: receipt, programAddress, space, lamports: rent }),
        publishReceiptInstruction(programAddress, receipt, publisher, bytes),
      ], message),
      signTransactionMessageWithSigners,
    );
    signature = await rpc.sendTransaction(getBase64EncodedWireTransaction(transaction), {
      encoding: 'base64', preflightCommitment: 'confirmed', skipPreflight: false,
    }).send();
    console.log('Submitted ' + signature);
    await waitForFinality(rpc, signature);
  }
  const account = await waitForFinalizedAnchor(rpc, receipt.address);
  if (!verifyReceiptAnchor(account, programAddress, publisher.address, bytes)) {
    throw new Error('The finalized account does not match the expected publisher and receipt bytes.');
  }
  console.log(JSON.stringify({ cluster: devnet ? 'devnet' : 'local', program: programAddress, receipt: receipt.address,
    ...(signature && { signature }), ...decodeReceiptAccount(account.data) }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
