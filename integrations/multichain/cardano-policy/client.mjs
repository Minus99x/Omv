// Native unsigned Lucid builders. UTxOs and wallet context are provided by the
// caller; signing, submission and independent confirmation remain explicit.
import {getAddressDetails,Data,Constr,validatorToAddress} from '@lucid-evolution/lucid';
const key=address=>{const detail=getAddressDetails(address);if(detail.paymentCredential?.type!=='Key')throw Error('Expected payment-key address');return detail.paymentCredential.hash};
const time=value=>{if(!Number.isSafeInteger(value)||value<0)throw Error('Invalid ledger time');return BigInt(value)};
export function policyClient(lucid,network,script){
 const address=validatorToAddress(network,script);
 function configuration({owner,destination,guardians,threshold,delayMs}){
  const o=key(owner),d=key(destination),g=guardians.map(key);
  // Application currently supports enterprise rescue/owner addresses. The
  // native validator also understands stake credentials on a rescue address.
  if(getAddressDetails(owner).stakeCredential||getAddressDetails(destination).stakeCredential)throw Error('Enterprise owner/rescue addresses required by this client');
  if(o===d||g.includes(o)||new Set(g).size!==g.length||!Number.isInteger(threshold)||threshold<1||threshold>g.length||typeof delayMs!=='bigint'||delayMs<1n)throw Error('Invalid policy configuration');
  return {ownerKey:o,rescueKey:d,guardianKeys:g,threshold,delayMs};
 }
 const datum=(p,t)=>Data.to(new Constr(0,[p.ownerKey,new Constr(0,[new Constr(0,[p.rescueKey]),new Constr(1,[])]),p.guardianKeys,BigInt(p.threshold),p.delayMs,time(t)]));
 const value=assets=>{if(!assets||typeof assets.lovelace!=='bigint'||assets.lovelace<=0n||Object.values(assets).some(x=>typeof x!=='bigint'||x<=0n))throw Error('Invalid locked value');return assets};
 return Object.freeze({address,
  expectedDatum(spec,lastActiveMs){return datum(configuration(spec),lastActiveMs)},
  enrollment(spec,assets,lastActiveMs){
   const p=configuration(spec);
   return lucid.newTx().pay.ToContract(address,{kind:'inline',value:datum(p,lastActiveMs)},value(assets)).addSignerKey(p.ownerKey);
  },
  action({spec,utxo,actorAddresses,kind,lastActiveMs,validFrom,validTo}){
   const p=configuration(spec);
   if(utxo.address!==address||utxo.datum!==datum(p,lastActiveMs))throw Error('Vault datum/address mismatch');
   const keys=actorAddresses.map(key);
   if(new Set(keys).size!==keys.length)throw Error('Distinct signers required');
   let tag;
   if(kind==='heartbeat'||kind==='cancel'){if(keys.length!==1||keys[0]!==p.ownerKey)throw Error('Owner signature required');tag=kind==='heartbeat'?0:2}
   else if(kind==='recover'){if(keys.length<p.threshold||keys.some(k=>!p.guardianKeys.includes(k))||time(validFrom)<time(lastActiveMs)+p.delayMs)throw Error('Recovery conditions not satisfied');tag=1}
   else throw Error('Unsupported action');
   let b=lucid.newTx().collectFrom([utxo],Data.to(new Constr(tag,[]))).attach.SpendingValidator(script);
   for(const k of keys)b=b.addSignerKey(k);
   if(validFrom!==undefined){time(validFrom);b=b.validFrom(validFrom)}
   if(validTo!==undefined){time(validTo);b=b.validTo(validTo)}
   const assets=value(utxo.assets);
   if(tag===0){if(time(validTo)<=time(validFrom)||time(validTo)<=time(lastActiveMs))throw Error('Heartbeat bounds do not advance');return b.pay.ToContract(address,{kind:'inline',value:datum(p,validTo)},assets)}
   return b.pay.ToAddress(tag===1?spec.destination:spec.owner,assets);
  }
 });
}
