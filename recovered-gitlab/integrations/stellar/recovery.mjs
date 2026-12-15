import {Account, Asset, Operation, TransactionBuilder, StrKey, BASE_FEE} from '@stellar/stellar-sdk';

// Classic Stellar bounded recovery: one or two contacts, all required.
// No private keys are accepted by these builders.
export function buildRecovery({owner,rescue,guardians,sequence,recoverySequence,inactivitySeconds,amount,networkPassphrase}) {
  if (![owner,rescue,...guardians].every(k=>StrKey.isValidEd25519PublicKey(k))) throw Error('invalid address');
  if (new Set([owner,rescue,...guardians]).size!==guardians.length+2 || guardians.length<1 || guardians.length>2) throw Error('distinct 1-of-1 or 2-of-2 contacts required');
  if (!Number.isSafeInteger(inactivitySeconds)||inactivitySeconds<=0) throw Error('invalid inactivity');
  if (!networkPassphrase || BigInt(recoverySequence)<=BigInt(sequence)+1n) throw Error('invalid network or recovery sequence');
  const tx=new TransactionBuilder(new Account(owner,(BigInt(recoverySequence)-1n).toString()),{fee:BASE_FEE,networkPassphrase})
    .setMinAccountSequence((BigInt(sequence)+1n).toString())
    .setMinAccountSequenceAge(inactivitySeconds)
    .setExtraSigners(guardians)
    .addOperation(Operation.payment({destination:rescue,asset:Asset.native(),amount}))
    .setTimeout(0).build();
  return {xdr:tx.toXDR(),hash:tx.hash().toString('hex')};
}
export function buildEnrollment({owner,sequence,networkPassphrase,hash}) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('invalid hash');
  return new TransactionBuilder(new Account(owner,sequence),{fee:BASE_FEE,networkPassphrase})
    .addOperation(Operation.setOptions({signer:{preAuthTx:Buffer.from(hash,'hex'),weight:1}}))
    .setTimeout(0).build().toXDR();
}
export function buildCancel({owner,sequence,networkPassphrase,hash}) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('invalid hash');
  return new TransactionBuilder(new Account(owner,sequence),{fee:BASE_FEE,networkPassphrase})
    .addOperation(Operation.setOptions({signer:{preAuthTx:Buffer.from(hash,'hex'),weight:0}}))
    .setTimeout(0).build().toXDR();
}
