// Explicit local emulator provenance reader. Native CML verifies transaction
// body hash and owner witness; the emulator independently anchors the tip UTxO.
// This does not authenticate unrelated deposits or a remote node's responses.
import {CML,Emulator,coreToOutRef,coreToTxOutput,getAddressDetails} from '@lucid-evolution/lucid';
import {policyClient} from './client.mjs';
const sameRef=(a,b)=>a.txHash===b.txHash&&a.outputIndex===b.outputIndex;
const sameValue=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.entries(a).every(([k,v])=>b[k]===v);
const entries=list=>Array.from({length:list?.len()??0},(_,i)=>list.get(i));
function inspect(cbor,ownerKey){
 if(typeof cbor!=='string'||!/^([a-f0-9]{2})+$/i.test(cbor))throw Error('Signed transaction CBOR required');
 const tx=CML.Transaction.from_cbor_hex(cbor),body=tx.body(),hash=CML.hash_transaction(body);
 if(!tx.is_valid())throw Error('Invalid transaction flag');
 if(!entries(body.required_signers()).some(k=>k.to_hex()===ownerKey))throw Error('Missing owner required signer');
 const witnesses=entries(tx.witness_set().vkeywitnesses()).filter(w=>w.vkey().hash().to_hex()===ownerKey);
 if(witnesses.length!==1||!witnesses[0].vkey().verify(hash.to_raw_bytes(),witnesses[0].ed25519_signature()))throw Error('Invalid owner witness');
 return {body,txHash:hash.to_hex()};
}
export async function openVerifiedCardanoVault({lucid,script,spec,assets,history}){
 const provider=lucid.config().provider;
 if(!(provider instanceof Emulator)||lucid.config().network!=='Custom')throw Error('Verified path requires the local emulator');
 const scope={...spec,guardians:[...spec.guardians]},value={...assets},policy=policyClient(lucid,'Custom',{...script});
 const ownerKey=getAddressDetails(scope.owner).paymentCredential?.hash;
 if(!Array.isArray(history)||!history.length)throw Error('Enrollment history required');
 const chain=history.map(({cbor,outputIndex,lastActiveMs})=>({cbor,outputIndex,lastActiveMs}));
 let tip;
 for(const {cbor,outputIndex,lastActiveMs} of chain){
  if(!Number.isSafeInteger(outputIndex)||outputIndex<0)throw Error('Invalid output index');
  const {body,txHash}=inspect(cbor,ownerKey),outputs=body.outputs();
  const confirmation=await provider.getTransactionStatus(txHash);
  if(confirmation.status!=='confirmed'||confirmation.confirmation?.txHash!==txHash)throw Error('Transaction not confirmed by local emulator');
  if(outputIndex>=outputs.len())throw Error('Output index absent');
  const out=coreToTxOutput(outputs.get(outputIndex));
  if(out.address!==policy.address||out.datum!==policy.expectedDatum(scope,lastActiveMs)||out.datumHash||out.scriptRef||!sameValue(out.assets,value))throw Error('Signed output does not match expected policy and value');
  if(tip){
   if(lastActiveMs<=tip.lastActiveMs||!entries(body.inputs()).map(coreToOutRef).some(ref=>sameRef(ref,tip))||!body.script_data_hash())throw Error('Invalid heartbeat lineage');
  }else if(body.script_data_hash())throw Error('Enrollment root must not spend a Plutus script');
  tip={txHash,outputIndex,lastActiveMs};
 }
 async function current(){
  if(lucid.config().provider!==provider)throw Error('Ledger context changed');
  const found=await lucid.utxosByOutRef([{txHash:tip.txHash,outputIndex:tip.outputIndex}]);
  if(found.length!==1||!sameRef(found[0],tip))throw Error('Verified vault is spent or absent');
  const u=found[0];
  if(u.address!==policy.address||u.datum!==policy.expectedDatum(scope,tip.lastActiveMs)||u.datumHash||u.scriptRef||!sameValue(u.assets,value))throw Error('Ledger output mismatch');
  return u;
 }
 await current();
 return Object.freeze({
  async status(){
   await current();const ledgerTime=provider.now();
   return Object.freeze({...tip,address:policy.address,ledgerTime,ready:BigInt(ledgerTime)>=BigInt(tip.lastActiveMs)+scope.delayMs,assets:Object.freeze({...value})});
  },
  async action({kind,actorAddresses,validFrom,validTo}){
   const utxo=await current();
   return policy.action({spec:scope,utxo,kind,actorAddresses,lastActiveMs:tip.lastActiveMs,validFrom,validTo});
  }
 });
}
