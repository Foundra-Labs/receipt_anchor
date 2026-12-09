# Foundra Receipt Anchor

Receipt Anchor records a SHA-256 digest of a file and the Solana address that signed its publication. The file stays with its owner. A verifier checks the expected program owner and publisher, then compares the digest to the exact file bytes. Each receipt record can be sealed once.

## Build and try it

Install [Lean through elan](https://lean-lang.org/install/) and Node.js 24 or newer.

```sh
npm ci
npm run build
npm test
```

The build checks the Lean proofs and compiles `build/receipt-anchor.so` with [lean-svm](https://github.com/aeyakovenko/lean-svm) in `--certify` mode. The test runs this exact binary in LiteSVM. Use `npm test -- receipt.json` to try your own receipt file. The default test uses a synthetic receipt.

### Verify the CI build logs

The verification workflow uploads `receipt-anchor-lean-build-<attempt>` with the original `lake build` stdout, stderr, and a receipt. The receipt records the checked-out commit, the Lean and Lake pin file hashes, and the build exit status. [Receipt Anchor verification runs](https://github.com/Foundra-Labs/receipt_anchor/actions/workflows/verify.yml)

Download the artifact while signed in to GitHub and extract it into `lean-build-logs`. Run the workflow's pinned verifier to check both logs against the receipt.

```sh
curl -fsSLo lean-ci.mjs https://raw.githubusercontent.com/Foundra-Labs/lean-directory/d1b6b96622298557f6ee106222729da8e6aa2711/scripts/lean-ci.mjs
node lean-ci.mjs verify lean-build-logs
```

## Program interface

Send a 32-byte digest with two accounts in order. The first is a writable receipt account owned by this program with 72 bytes of data. The second is the publisher. They must be distinct and both sign. The instruction writes a version of 1 in the first eight bytes, the publisher in the next 32 bytes, and the digest in the final 32 bytes. [The client](client.mjs) builds the instruction and verifies an account against a file.

[The Lean proofs](FoundraReceiptAnchor.lean) show that successful publication with a well-formed account buffer writes version 1 and copies the full 32-byte publisher key and 32-byte digest. Success at the entrypoint requires exactly two non-duplicate account entries with both runtime signer flags set, a 32-byte digest, and a writable, program-owned 72-byte receipt with version zero. The entrypoint rejects every instruction that targets an already sealed receipt and preserves the entire state. Successful instructions write only within the target record, leaving disjoint records unchanged. LiteSVM checks the compiled program separately, including account count, ownership, size, and transaction signer roles. A commitment establishes the file’s bytes and the publishing key. Use the application’s own verifier to check claims or signatures inside the file.

## Live devnet example

The deployed 1,456-byte program matches the certified build. Its SHA-256 is `46bf177cb74c5307513082efcd5df3fa5de472d54be93eac38985ae593042043`. [Program on Solana Explorer](https://explorer.solana.com/address/AHrSGiiiKs976UwhbM4NQynUmAQUcBp67D9zRGUxFTSY?cluster=devnet)

The test publisher anchored a synthetic x402 receipt with SHA-256 `73dce5f08bd68fb27763b3623b87ef530ea5dc79dac1acaa3297a0c4c6344fb6`. Account creation and publication used 230 compute units and paid a 10,000-lamport transaction fee, separate from the rent-exempt account balance. [Finalized transaction](https://explorer.solana.com/tx/2HuDdAu7cWP57UaidhVnGCqhSsBirNUoH3PnKDnreK4XGwxuVYrtqCRs91AESgwGTNee8aU4vBcZpnQWoNihSP3y?cluster=devnet) · [Receipt account](https://explorer.solana.com/address/CJiw4aeHtrqCLBfUzM8kCLFVsU81q4AYDjh89UjkHKgc?cluster=devnet)

## Deploy your own devnet instance

Prepare a dedicated test publisher funded with devnet SOL and separate CLI keypairs for the program, buffer, and receipt. Keep the keypairs outside the repository. Set the variables below to their file paths and use a synthetic receipt for this example.

```sh
solana --url https://api.devnet.solana.com --keypair "$PUBLISHER_KEY" program deploy \
  --program-id "$PROGRAM_KEY" --buffer "$BUFFER_KEY" --upgrade-authority "$PUBLISHER_KEY" \
  --use-rpc --max-len 1456 build/receipt-anchor.so
PROGRAM_ID=$(solana-keygen pubkey "$PROGRAM_KEY")
solana --url https://api.devnet.solana.com --commitment finalized program dump "$PROGRAM_ID" "$DUMP_FILE"
cmp build/receipt-anchor.so "$DUMP_FILE" && node publish.mjs "$PROGRAM_ID" "$PUBLISHER_KEY" "$RECEIPT_KEY" receipt.json
```

The publisher checks the devnet genesis hash, submits the digest, and verifies the account after finality. Re-run the command with the same receipt key and bytes to verify the existing record. For a local validator, pass its loopback RPC URL as the last argument.

## Verify an existing receipt

Obtain the expected program and publisher addresses from a source you trust. Use the address of the receipt account and the original receipt file. The verifier needs no signer and reads at finalized commitment.

```sh
node verify.mjs "$PROGRAM_ID" "$RECEIPT_ADDRESS" "$PUBLISHER_ADDRESS" receipt.json
```

The command prints the verified digest and exits with an error if the account is missing, has the wrong owner or publisher, or stores a different digest. It sends the account address to the RPC and hashes the file locally. Pass a loopback RPC URL as the final argument to test against a local validator.

## Contribute

Open an issue to share a reproducibility result or propose a focused change in a pull request from your fork. Include the release tag or commit, the command you ran, and the expected and observed results. Run the [build and test commands](#build-and-try-it) for the affected release. Use a synthetic receipt or public Solana devnet records in examples. Maintainers review pull requests and handle releases.

Send vulnerability reports through the [security policy](SECURITY.md).
