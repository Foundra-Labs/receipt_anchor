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

## Program interface

Send a 32-byte digest with two accounts in order. The first is a writable receipt account owned by this program with 72 bytes of data. The second is the publisher. They must be distinct and both sign. The instruction writes a version of 1 in the first eight bytes, the publisher in the next 32 bytes, and the digest in the final 32 bytes. [The client](client.mjs) builds the instruction and verifies an account against a file.

[The Lean source](FoundraReceiptAnchor.lean) proves that a sealed record rejects another write without changing memory, a successful seal sets its version, missing signatures leave memory unchanged, and invalid digest lengths fail before any write. LiteSVM checks the compiled program separately, including account ownership, size, and transaction signer roles. The proofs cover the stated properties within lean-svm’s runtime model. A commitment establishes the file’s bytes and the publishing key. Use the application’s own verifier to check claims or signatures inside the file.

## Devnet rehearsal

The program has been validated locally. To rehearse deployment, prepare a dedicated test publisher funded with devnet SOL and separate CLI keypairs for the program, buffer, and receipt. Keep the keypairs outside the repository. Set the variables below to their file paths and use a synthetic receipt for this example.

```sh
solana --url https://api.devnet.solana.com --keypair "$PUBLISHER_KEY" program deploy \
  --program-id "$PROGRAM_KEY" --buffer "$BUFFER_KEY" --upgrade-authority "$PUBLISHER_KEY" \
  --use-rpc --max-len 1456 build/receipt-anchor.so
PROGRAM_ID=$(solana-keygen pubkey "$PROGRAM_KEY")
solana --url https://api.devnet.solana.com --commitment finalized program dump "$PROGRAM_ID" "$DUMP_FILE"
cmp build/receipt-anchor.so "$DUMP_FILE" && node publish.mjs "$PROGRAM_ID" "$PUBLISHER_KEY" "$RECEIPT_KEY" receipt.json
```

The publisher checks the devnet genesis hash, submits the digest, and verifies the account after finality. Re-run the command with the same receipt key and bytes to verify the existing record. For a local validator, pass its loopback RPC URL as the last argument.
