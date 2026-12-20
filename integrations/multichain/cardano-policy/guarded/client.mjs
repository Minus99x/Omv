// Native unsigned guarded Cardano policy builders. The one-shot enrollment
// marker is bound to one owner-controlled seed input and the policy datum.
import {Data,Constr,datumToHash,mintingPolicyToId,getAddressDetails,validatorToAddress} from '@lucid-evolution/lucid';
const key=address=>{const d=getAddressDetails(address);if(d.paymentCredential?.type!=='Key'||d.stakeCredential)throw Error('Enterprise payment key required');return d.paymentCredential.hash;};
const t=v=>{if(!Number.isSafeInteger(v)||v<0)throw Error('Invalid time');return BigInt(v)};
const seedDatum=seed=>{if(!/^[0-9a-f]{64}$/.test(seed.txHash)||!Number.isSafeInteger(seed.outputIndex)||seed.outputIndex<0)throw Error('Invalid seed outpoint');return new Constr(0,[seed.txHash,BigInt(seed.outputIndex)])};
export function guardedClient(lucid,network,script){
 const address=validatorToAddress(network,script),id=mintingPolicyToId(script);
 function fields(spec){
   const o=key(spec.owner),d=key(spec.destination),g=spec.guardians.map(key);
   if(o===d||g.includes(o)||new Set(g).size!==g.length||g.length>32||!Number.isInteger(spec.threshold)||spec.threshold<1||spec.threshold>g.length||typeof spec.delayMs!=='bigint'||spec.delayMs<=0n)throw Error('Invalid policy');
   return [o,new Constr(0,[new Constr(0,[d]),new Constr(1,[])]),g,BigInt(spec.threshold),spec.delayMs];
 }
 const unit=seed=>id+datumToHash(Data.to(seedDatum(seed)));
 const datum=(spec,last,seed)=>Data.to(new Constr(0,[...fields(spec),t(last),seedDatum(seed)]));
 function enrollment(spec,assets,seed,from,until){
   if(seed.address!==spec.owner||from>=until||Object.keys(assets).some(k=>k.startsWith(id))||assets.lovelace<=0n)throw Error('Invalid owner seed or enrollment assets');
   const marker=unit(seed);
   return lucid.newTx().collectFrom([seed]).mintAssets({[marker]:1n},Data.to(new Constr(0,[]))).attach.MintingPolicy(script)
      .pay.ToContract(address,{kind:'inline',value:datum(spec,until,seed)},{...assets,[marker]:1n}).addSignerKey(key(spec.owner)).validFrom(from).validTo(until);
 }
 function action({spec,seed,utxo,actorAddresses,kind,lastActiveMs,validFrom,validTo}){
   const [o,,g]=fields(spec),actors=actorAddresses.map(key),marker=unit(seed);
   if(utxo.address!==address||utxo.datum!==datum(spec,lastActiveMs,seed)||utxo.assets[marker]!==1n||Object.keys(utxo.assets).filter(x=>x.startsWith(id)).length!==1)throw Error('Unverified guarded vault');
   if(new Set(actors).size!==actors.length||validFrom>=validTo)throw Error('Distinct signers and finite bounds required');
   let tag;
   if(kind==='heartbeat'||kind==='cancel'){
     if(actors.length!==1||actors[0]!==o)throw Error('Owner authorization required');tag=kind==='heartbeat'?0:2;
   }else if(kind==='recover'){
     if(actors.length<spec.threshold||actors.some(x=>!g.includes(x))||t(validFrom)<t(lastActiveMs)+spec.delayMs)throw Error('Recovery conditions not satisfied');tag=1;
   }else throw Error('Unknown action');
   let b=lucid.newTx().collectFrom([utxo],Data.to(new Constr(tag,[]))).attach.SpendingValidator(script).validFrom(validFrom).validTo(validTo);
   for(const a of actors)b=b.addSignerKey(a);
   if(tag===0){
     if(validTo<=lastActiveMs)throw Error('Heartbeat must advance');
     return b.pay.ToContract(address,{kind:'inline',value:datum(spec,validTo,seed)},utxo.assets);
   }
   const payout={...utxo.assets};delete payout[marker];
   return b.mintAssets({[marker]:-1n},Data.to(new Constr(1,[]))).attach.MintingPolicy(script).pay.ToAddress(tag===1?spec.destination:spec.owner,payout);
 }
 return Object.freeze({address,policyId:id,markerUnit:unit,expectedDatum:datum,enrollment,action});
}
