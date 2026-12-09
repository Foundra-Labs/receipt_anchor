import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getCreateAccountInstruction } from '@solana-program/system';
import {
  AccountRole, address, appendTransactionMessageInstructions, createTransactionMessage, generateKeyPairSigner,
  lamports, pipe, setTransactionMessageFeePayerSigner, signTransactionMessageWithSigners,
} from '@solana/kit';
import { FailedTransactionMetadata, LiteSVM } from 'litesvm';
import { decodeReceiptAccount, publishReceiptInstruction, RECEIPT_ACCOUNT_SIZE, verifyReceiptAnchor } from './client.mjs';

const svm = new LiteSVM();
const [program, payer, publisher, receipt] = await Promise.all(Array.from({ length: 4 }, () => generateKeyPairSigner()));
const programBytes = readFileSync(new URL('./build/receipt-anchor.so', import.meta.url));
const receiptBytes = process.argv[2] ? readFileSync(process.argv[2]) : Buffer.from('{"fixture":"foundra-lean-receipt"}\n');
const changedBytes = Buffer.concat([receiptBytes, Buffer.from(' ')]);
svm.addProgram(program.address, programBytes);
svm.airdrop(payer.address, lamports(2_000_000_000n));
svm.airdrop(publisher.address, lamports(1_000_000n));

async function send(...instructions) {
  const transaction = await pipe(
    createTransactionMessage({ version: 0 }),
    message => setTransactionMessageFeePayerSigner(payer, message),
    message => svm.setTransactionMessageLifetimeUsingLatestBlockhash(message),
    message => appendTransactionMessageInstructions(instructions, message),
    signTransactionMessageWithSigners,
  );
  return svm.sendTransaction(transaction);
}

function createReceipt(newAccount, programAddress = program.address, size = RECEIPT_ACCOUNT_SIZE) {
  return getCreateAccountInstruction({
    payer, newAccount, programAddress, space: BigInt(size),
    lamports: svm.minimumBalanceForRentExemption(BigInt(size)),
  });
}

function expectSuccess(result) {
  assert.ok(!(result instanceof FailedTransactionMetadata), result.toString());
  return result;
}

async function expectRejection(testReceipt, instruction, pattern) {
  const before = Buffer.from(svm.getAccount(testReceipt.address).data);
  const result = await send(instruction);
  assert.ok(result instanceof FailedTransactionMetadata, 'Expected the program to reject the instruction.');
  assert.match(result.meta().logs().join('\n'), pattern);
  assert.deepEqual(Buffer.from(svm.getAccount(testReceipt.address).data), before);
}

const publish = (account, bytes = receiptBytes) => publishReceiptInstruction(program.address, account, publisher, bytes);
const published = expectSuccess(await send(createReceipt(receipt), publish(receipt)));
const anchored = svm.getAccount(receipt.address);
const commitment = decodeReceiptAccount(anchored.data);
assert.equal(commitment.publisher, publisher.address);
assert.equal(commitment.digest, createHash('sha256').update(receiptBytes).digest('hex'));
assert.equal(verifyReceiptAnchor(anchored, program.address, publisher.address, receiptBytes), true);
assert.equal(verifyReceiptAnchor(anchored, program.address, publisher.address, changedBytes), false);
assert.equal(verifyReceiptAnchor(anchored, program.address, payer.address, receiptBytes), false);
assert.equal(verifyReceiptAnchor(anchored, payer.address, publisher.address, receiptBytes), false);
await expectRejection(receipt, publish(receipt, changedBytes), /uninitialized account|already initialized/i);

const empty = await generateKeyPairSigner();
expectSuccess(await send(createReceipt(empty)));
const pending = publish(empty);
await expectRejection(empty, { ...pending, accounts: [pending.accounts[0]] }, /invalid (program )?argument/i);
await expectRejection(empty, { ...pending, accounts: [
  ...pending.accounts, { address: receipt.address, role: AccountRole.READONLY },
] }, /invalid (program )?argument/i);
await expectRejection(empty, { ...pending, accounts: [
  { address: empty.address, role: AccountRole.WRITABLE }, pending.accounts[1],
] }, /missing required signature/i);
await expectRejection(empty, { ...pending, accounts: [
  pending.accounts[0], { address: publisher.address, role: AccountRole.READONLY },
] }, /missing required signature/i);
await expectRejection(empty, { ...pending, accounts: [
  { ...pending.accounts[0], role: AccountRole.READONLY_SIGNER }, pending.accounts[1],
] }, /invalid account data/i);
await expectRejection(empty, { ...pending, accounts: [pending.accounts[0], pending.accounts[0]] }, /invalid account data/i);
await expectRejection(empty, { ...pending, data: pending.data.subarray(0, 31) }, /invalid instruction data/i);

const wrongOwner = await generateKeyPairSigner();
const wrongSize = await generateKeyPairSigner();
expectSuccess(await send(createReceipt(wrongOwner, address('11111111111111111111111111111111'))));
expectSuccess(await send(createReceipt(wrongSize, program.address, RECEIPT_ACCOUNT_SIZE - 1)));
await expectRejection(wrongOwner, publish(wrongOwner), /provided owner is not allowed/i);
await expectRejection(wrongSize, publish(wrongSize), /invalid account data/i);

console.log(JSON.stringify({
  localVm: 'LiteSVM',
  sealed: commitment,
  binaryBytes: programBytes.length,
  transactionComputeUnits: Number(published.computeUnitsConsumed()),
  rejected: ['changed receipt bytes', 'unexpected publisher', 'wrong program', 'overwrite',
    'missing account', 'extra account',
    'unsigned receipt', 'unsigned publisher', 'readonly receipt', 'duplicate account', 'short digest', 'wrong owner', 'wrong account size'],
}, null, 2));
