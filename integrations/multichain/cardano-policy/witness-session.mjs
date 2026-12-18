// Native CIP-30-style partial witness exchange, scoped to the already reviewed
// transaction body in a disposable local Lucid session. No private keys enter.
import {CML,Emulator,getAddressDetails} from '@lucid-evolution/lucid';
const entries=list=>Array.from({length:list?.len()??0},(_,i)=>list.get(i));
const hashKey=address=>{
 const p=getAddressDetails(address).paymentCredential;
 if(p?.type!=='Key')throw Error('Expected classic payment-key signer');
 return p.hash;
};
const same=(a,b)=>{const sorted=[...b].sort();return a.length===b.length&&[...a].sort().every((v,i)=>v===sorted[i])};
export async function createCardanoWitnessSession({lucid,completed,actorAddresses,assertActive}){
 const provider=lucid.config().provider;
 if(!(provider instanceof Emulator)||lucid.config().network!=='Custom'||typeof assertActive!=='function')throw Error('Local verified vault required');
 const required=actorAddresses.map(hashKey);
 if(!required.length||new Set(required).size!==required.length)throw Error('Distinct expected signers required');
 const cbor=completed.toCBOR(),tx=CML.Transaction.from_cbor_hex(cbor),body=tx.body(),digest=CML.hash_transaction(body);
 const bodyHash=digest.to_hex(),keys=entries(body.required_signers()).map(k=>k.to_hex());
 if(!same(keys,required)||tx.witness_set().vkeywitnesses()?.len())throw Error('Unsigned transaction required signer set mismatch');
 const witnessSets=new Map();let closed=false,cancelled=false;
 async function active(){
  if(closed||lucid.config().provider!==provider)throw Error('Witness session closed or ledger changed');
  await assertActive();
  if(closed||lucid.config().provider!==provider)throw Error('Witness session closed or ledger changed');
 }
 function inspect(witness){
  const key=witness.vkey(),id=key.hash().to_hex();
  if(!required.includes(id)||!key.verify(digest.to_raw_bytes(),witness.ed25519_signature()))throw Error('Wrong signer or transaction body');
  return id;
 }
 await active();
 return Object.freeze({cbor,bodyHash,status:()=>Object.freeze({received:witnessSets.size,required:required.length,closed}),
  async attach(witnessCbor){
   await active();
   const w=CML.TransactionWitnessSet.from_cbor_hex(witnessCbor);
   if(w.bootstrap_witnesses()||w.native_scripts()||w.plutus_v1_scripts()||w.plutus_v2_scripts()||w.plutus_v3_scripts()||w.plutus_datums()||w.redeemers())
    throw Error('Only a detached payment-key witness is accepted');
   const list=entries(w.vkeywitnesses());
   if(list.length!==1)throw Error('Exactly one detached payment-key witness required');
   const id=inspect(list[0]);
   if(witnessSets.has(id))throw Error('Duplicate witness');
   witnessSets.set(id,witnessCbor);
  },
  async complete(){
   await active();
   if(witnessSets.size!==required.length)throw Error('Witness quorum incomplete');
   closed=true;
   const signed=await lucid.fromTx(cbor).assemble([...witnessSets.values()]).complete();
   const final=CML.Transaction.from_cbor_hex(signed.toCBOR());
   if(CML.hash_transaction(final.body()).to_hex()!==bodyHash||
      !same(entries(final.witness_set().vkeywitnesses()).map(inspect),required))
     throw Error('Assembled native body or witness mismatch');
   await assertActive();
   if(cancelled||lucid.config().provider!==provider)throw Error('Witness session cancelled or ledger changed during assembly');
   return signed;
  },
  cancel(){cancelled=closed=true;witnessSets.clear()}
 });
}
