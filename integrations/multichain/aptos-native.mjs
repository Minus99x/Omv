// OmegaVault adapter using Aptos Labs BCS and Ed25519 primitives.
// Legacy unrotated Ed25519 accounts only; no ledger/account-rotation assertion.
import {AccountAddress,Ed25519PublicKey,Ed25519Signature,RawTransaction,SimpleTransaction,
  EntryFunction,TransactionPayloadEntryFunction,U64,ChainId,generateSigningMessageForTransaction,
  SignedTransaction,TransactionAuthenticatorEd25519} from '@aptos-labs/ts-sdk';
export function aptosAddress(value) {
  if(typeof value!=='string'||!/^0x[0-9a-fA-F]{64}$/.test(value)||/^0x0+$/.test(value)) return;
  return AccountAddress.fromString(value).toStringLong();
}
function checkedKey(address,publicKey) {
  if(!(publicKey instanceof Uint8Array)||publicKey.length!==32) return;
  const key=new Ed25519PublicKey(publicKey);
  if(key.authKey().derivedAddress().toStringLong()===address) return key;
}
export function verifyAptosProof(address,bytes,proof) {
  const key=checkedKey(address,proof?.publicKey);
  return !!key && proof.signature instanceof Uint8Array && proof.signature.length===64 &&
    key.verifySignature({message:bytes,signature:new Ed25519Signature(proof.signature)});
}
const u64=v=>typeof v==='bigint'&&v>=0n&&v<2n**64n;
export function prepareAptosTransfer({sender,destination,amount,sequence,chainId,maxGas,gasPrice,expirationSecs}) {
  sender=aptosAddress(sender); destination=aptosAddress(destination);
  if(!sender||!destination||sender===destination||!u64(amount)||!amount||
      !u64(sequence)||!u64(maxGas)||!maxGas||!u64(gasPrice)||!gasPrice||
      !u64(expirationSecs)||!expirationSecs||!Number.isInteger(chainId)||chainId<1||chainId>255)
    throw Error('Invalid Aptos transfer context');
  const raw=new RawTransaction(AccountAddress.fromString(sender),sequence,
    new TransactionPayloadEntryFunction(EntryFunction.build('0x1::aptos_account','transfer',[],
      [AccountAddress.fromString(destination),new U64(amount)])),
    maxGas,gasPrice,expirationSecs,new ChainId(chainId));
  const bytes=generateSigningMessageForTransaction(new SimpleTransaction(raw));
  return Object.freeze({sender,destination,amount,sequence,chainId,
    payload:()=>new Uint8Array(bytes),
    unsignedBcs:()=>raw.bcsToBytes(),
    assemble(proof) {
      if(!verifyAptosProof(sender,bytes,proof)) throw Error('Invalid native signature');
      return new SignedTransaction(raw,new TransactionAuthenticatorEd25519(
        new Ed25519PublicKey(proof.publicKey),new Ed25519Signature(proof.signature))).bcsToBytes();
    }
  });
}
