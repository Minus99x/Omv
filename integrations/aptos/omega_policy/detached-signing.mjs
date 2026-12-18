// Native Aptos SDK BCS review/authorization boundary. No keys and no broadcast.
// The caller's readState must be the deployment-bound native ledger reader;
// the offline tests exercise cryptography and freshness, not a validator.
import {AccountAddress,AccountAuthenticator,AccountAuthenticatorEd25519,AuthenticationKey,
  Deserializer,SimpleTransaction,generateSigningMessageForTransaction} from '@aptos-labs/ts-sdk';

const full=value=>{
  if(typeof value!=='string'||!/^0x[0-9a-f]{64}$/i.test(value))throw Error('Expected exact Aptos address or authentication key');
  return AccountAddress.fromString(value).toStringLong();
};
const decode=(T,bytes)=>{
  const d=new Deserializer(bytes),v=T.deserialize(d);d.assertFinished();return v;
};
const hex=bytes=>Buffer.from(bytes).toString('hex');
const unhex=value=>{
  if(typeof value!=='string'||!/^0x(?:[0-9a-f]{2})+$/.test(value)||value.length>32770)
    throw Error('Expected canonical BCS hex');
  return new Uint8Array(Buffer.from(value.slice(2),'hex'));
};
const uint=value=>{
  if(typeof value!=='bigint'||value<0n||value>=2n**64n)throw Error('Expected native u64');
  return value;
};
export async function prepareAptosSignatureReview({transaction,actor,state,readState,maxFeeOctas}){
  actor=full(actor);
  if(!(transaction instanceof SimpleTransaction)||transaction.feePayerAddress!==undefined||
     typeof readState!=='function'||typeof state?.scope!=='string'||!state.scope||typeof state?.policyFingerprint!=='string')
    throw Error('Expected reviewed single-sender transaction');
  const current=Object.freeze({scope:state.scope,policyFingerprint:state.policyFingerprint,
    authenticationKey:full(state.authenticationKey),sequence:uint(state.sequence),ledgerSeconds:uint(state.ledgerSeconds)});
  const bytes=Uint8Array.from(transaction.bcsToBytes()),encoded='0x'+hex(bytes);
  const raw=decode(SimpleTransaction,bytes).rawTransaction;
  const fee=raw.max_gas_amount*raw.gas_unit_price;
  if(raw.sender.toStringLong()!==actor||raw.chain_id.chainId!==4||raw.sequence_number!==current.sequence||
      raw.expiration_timestamp_secs<=current.ledgerSeconds||uint(maxFeeOctas)<fee)
    throw Error('Sender, chain, sequence, expiry or fee mismatch');
  const fresh=async()=>{
    const s=await readState();
    if(s.scope!==current.scope||s.policyFingerprint!==current.policyFingerprint||
      full(s.authenticationKey)!==current.authenticationKey||uint(s.sequence)!==current.sequence||
      uint(s.ledgerSeconds)<current.ledgerSeconds||s.ledgerSeconds>=raw.expiration_timestamp_secs)
      throw Error('Stale Aptos review');
  };
  await fresh();
  let used=false;
  return Object.freeze({
    review:Object.freeze({actor,scope:current.scope,authenticationKey:current.authenticationKey,policyFingerprint:current.policyFingerprint,
      sequence:current.sequence,expirySeconds:raw.expiration_timestamp_secs,maxFeeOctas:fee,transactionBcs:encoded,
      signingMessage:'0x'+hex(generateSigningMessageForTransaction(decode(SimpleTransaction,bytes)))}),
    cancel(){used=true;},
    async accept({transactionBcs,authenticatorBcs}){
      if(used)throw Error('Aptos review consumed or cancelled');
      used=true;
      if(transactionBcs!==encoded)throw Error('Wallet changed transaction bytes');
      const tx=decode(SimpleTransaction,bytes),auth=decode(AccountAuthenticator,unhex(authenticatorBcs));
      if(!(auth instanceof AccountAuthenticatorEd25519)||auth.bcsToHex().toString()!==authenticatorBcs||
          AuthenticationKey.fromPublicKey({publicKey:auth.public_key}).derivedAddress().toStringLong()!==current.authenticationKey||
          !auth.public_key.verifySignature({message:generateSigningMessageForTransaction(tx),signature:auth.signature}))
        throw Error('Wrong Aptos key or signature');
      // Check the ledger again after consent; authentication keys and account
      // addresses can differ after a native key rotation.
      await fresh();
      return {transaction:tx,senderAuthenticator:auth};
    }
  });
}
