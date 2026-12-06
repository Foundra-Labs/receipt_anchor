import LeanSVM.Input

set_option warningAsError true

open LeanSVM

namespace Foundra.ReceiptAnchor

abbrev digestSize : UInt64 := 32
abbrev recordSize : UInt64 := 72
abbrev publisherOffset : UInt64 := 8
abbrev digestOffset : UInt64 := 40

@[inline] def requireSignatures (receipt publisher : AccountView) : SolanaM Unit := do
  AccountView.requireSigner receipt
  AccountView.requireSigner publisher

/-- Initialize the fixed-size record after account and instruction checks. -/
@[inline] def initializeRecord (receipt : AccountView) (publisherKey digest : Ptr) : SolanaM Unit := do
  let version ← AccountView.readDataU64 receipt 0
  SolanaM.require (version == 0) Err.accountAlreadyInitialized
  let data := AccountView.dataPtr receipt
  pubkeyCopy (data + publisherOffset) publisherKey
  pubkeyCopy (data + digestOffset) digest
  AccountView.writeDataU64 receipt 0 1

@[inline] def publish (receipt publisher : AccountView) (programId : Ptr) (ix : ByteSlice) : SolanaM Unit := do
  SolanaM.require (ix.len == digestSize) Err.invalidInstructionData
  AccountView.requireNonDup receipt
  AccountView.requireNonDup publisher
  requireSignatures receipt publisher
  AccountView.requireWritable receipt
  requireKeyEq (AccountView.ownerPtr receipt) programId Err.illegalOwner
  let size ← AccountView.dataLen receipt
  SolanaM.require (size == recordSize) Err.invalidAccountData
  initializeRecord receipt (AccountView.keyPtr publisher) ix.ptr

def entrypoint (input : Ptr) : SolanaM Unit := do
  let count ← Input.numAccounts input
  SolanaM.require (count == 2) Err.invalidArgument
  let (receipt, publisher, ix, programId) ← Input.parse2 input
  publish receipt publisher programId ix

theorem sealedRecordUnchanged (receipt publisherKey digest : Ptr) (state : SvmState)
    (sealed : state.readU64 (receipt + ABI.accDataOffset) ≠ 0) :
    SolanaM.runEntry (initializeRecord receipt publisherKey digest) state =
      (Err.accountAlreadyInitialized, state) := by
  simp [initializeRecord, AccountView.readDataU64, rawLoadU64, SolanaM.runEntry, Bind.bind,
    SolanaM.bind, SolanaM.require, SolanaM.fail, sealed]

theorem sealInstallsVersion (receipt publisherKey digest : Ptr) (state : SvmState)
    (empty : state.readU64 (receipt + ABI.accDataOffset) = 0) :
    let result := SolanaM.runEntry (initializeRecord receipt publisherKey digest) state
    result.1 = 0 ∧ result.2.readU64 (receipt + ABI.accDataOffset) = 1 := by
  simp [initializeRecord, AccountView.readDataU64, AccountView.writeDataU64, AccountView.dataPtr,
    pubkeyCopy, rawLoadU64, rawStoreU64, SolanaM.runEntry, Bind.bind, SolanaM.bind,
    SolanaM.require, SolanaM.pure, SvmState.readU64_writeU64_same, empty]

theorem receiptSignatureRequired (receipt publisher : AccountView) (state : SvmState)
    (unsigned : state.readU8 (receipt + ABI.accIsSignerOffset) = 0) :
    SolanaM.runEntry (requireSignatures receipt publisher) state =
      (Err.missingRequiredSignature, state) := by
  simp [requireSignatures, AccountView.requireSigner, AccountView.isSigner, rawLoadU8,
    SolanaM.runEntry, Bind.bind, Pure.pure, SolanaM.bind, SolanaM.pure, SolanaM.require,
    SolanaM.fail, unsigned]

theorem publisherSignatureRequired (receipt publisher : AccountView) (state : SvmState)
    (receiptSigned : state.readU8 (receipt + ABI.accIsSignerOffset) ≠ 0)
    (unsigned : state.readU8 (publisher + ABI.accIsSignerOffset) = 0) :
    SolanaM.runEntry (requireSignatures receipt publisher) state =
      (Err.missingRequiredSignature, state) := by
  simp [requireSignatures, AccountView.requireSigner, AccountView.isSigner, rawLoadU8,
    SolanaM.runEntry, Bind.bind, Pure.pure, SolanaM.bind, SolanaM.pure, SolanaM.require,
    SolanaM.fail, receiptSigned, unsigned]

theorem malformedDigestUnchanged (receipt publisher programId : Ptr) (ix : ByteSlice) (state : SvmState)
    (wrongLength : ix.len ≠ digestSize) :
    SolanaM.runEntry (publish receipt publisher programId ix) state =
      (Err.invalidInstructionData, state) := by
  simp [publish, SolanaM.runEntry, Bind.bind, SolanaM.bind, SolanaM.require, SolanaM.fail, wrongLength]

end Foundra.ReceiptAnchor
