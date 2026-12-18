// Enrollment preparation only. Guardians prove control of nominated keys.
// This checklist cannot release funds or replace on-chain authorization.
import {createHash} from 'node:crypto';
import {checkDestinations} from './destinations.mjs';
import {requestProof} from './enrollment.mjs';
import {cardanoPaymentKey} from './utxo-proof.mjs';

export function prepareEnrollment({origin, chain, network, owner, destination, guardians, threshold, delayMs}) {
  if (!Array.isArray(guardians) || !Number.isSafeInteger(threshold) ||
      threshold<1 || threshold>guardians.length || typeof delayMs!=='bigint' ||
      delayMs<1n || delayMs>=2n**64n) throw Error('Invalid quorum or inactivity period');
  const normalized=checkDestinations([owner,destination,...guardians].map(address=>({chain,address})))
    .map(item=>item.canonical);
  if (normalized.some(v=>!v)) throw Error('Invalid address');
  const [actor,target,...members]=normalized;
  if (actor===target || members.includes(actor) || new Set(members).size!==members.length)
    throw Error('Invalid owner, destination or duplicate guardian');
  if(chain==='cardano'){
    // Distinct base addresses can share one payment key. Do not count it twice.
    const keys=[actor,...members].map(cardanoPaymentKey);
    if(keys.some(k=>!k)||new Set(keys).size!==keys.length||cardanoPaymentKey(target)===keys[0])
      throw Error('Distinct Cardano payment keys required');
  }
  const policy=Object.freeze({version:1,chain,network,owner:actor,destination:target,
    guardians:Object.freeze(members.sort()),threshold,delayMs:delayMs.toString()});
  const policyHash=createHash('sha256').update('OmegaVault enrollment v1\n').update(JSON.stringify(policy)).digest('hex');
  const challenges=new Map([actor,...members].map(address=>[address,requestProof({origin,chain,network,address,policyHash,policy})]));
  const expires=Math.min(...[...challenges.values()].map(c=>c.expires));
  const verified=new Set();
  let closed=false;
  const active=()=>!closed && Date.now()<expires;
  function status(){
    return {active:active(),ownerVerified:verified.has(actor),
      guardiansVerified:members.filter(address=>verified.has(address)).length,
      allKeysVerified:active() && verified.size===challenges.size};
  }
  return Object.freeze({policy,policyHash,expires,status,
    message(address){
      if(!active() || !challenges.has(address)) throw Error('Unknown account or inactive session');
      return challenges.get(address).message;
    },
    async submit(address,signature){
      if(!active() || !challenges.has(address)) return false;
      if(!await challenges.get(address).consume(signature) || !active()) return false;
      verified.add(address);
      return true;
    },
    // Consume once for unsigned transaction preparation only. No signing authority.
    takeForReview(expected){
      if(!status().allKeysVerified || expected?.policyHash!==policyHash || expected.chain!==chain ||
         expected.network!==network || expected.owner!==actor) throw Error("Enrollment review mismatch or incomplete proofs");
      closed=true;
      verified.clear();
      challenges.clear();
      return policy;
    },
    cancel(){closed=true;verified.clear();challenges.clear();}
  });
}
