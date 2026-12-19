// Shared browser/Node enrollment proof/session logic. No private keys or ledger access.
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
const utf8=new TextEncoder();
export const hashPolicy=serialized=>bytesToHex(sha256(utf8.encode('OmegaVault enrollment v1\n'+serialized)));
export function requestProofCore({origin,chain,network,canonical,policyHash,policy,allowLoopback=false},verify) {
  if (typeof origin !== 'string' || !(origin.startsWith('https://') || (allowLoopback && /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin))) || new URL(origin).origin !== origin ||
      typeof network !== 'string' || !/^[a-zA-Z0-9:._-]{1,96}$/.test(network) ||
      typeof policyHash !== 'string' || !/^[a-f0-9]{64}$/.test(policyHash))
    throw new TypeError('Require HTTPS or explicitly scoped loopback origin, network and 32-byte policy hash');
  const review = [];
  if (policy !== undefined) {
    const serialized = JSON.stringify(policy);
    const hash = hashPolicy(serialized);
    if (hash !== policyHash) throw Error('Policy digest mismatch');
    const bound = JSON.parse(serialized);
    const role = canonical === bound.owner ? 'owner' : 'guardian';
    if (bound.chain !== chain || bound.network !== network ||
        (role === 'guardian' && !bound.guardians.includes(canonical)))
      throw Error('Policy participant mismatch');
    review.push('Signing role ' + role, 'Enrollment policy ' + serialized);
  }
  const expires = Date.now()+300000;
  const message = ['OmegaVault enrollment key proof v1', 'No transfer or recovery authorization',
    origin, chain, network, canonical, ...review, policyHash, bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32))), String(expires)].join('\n');
  const bytes = utf8.encode(message);
  let consumed = false;
  return Object.freeze({message,expires,async consume(signature,isCurrent=()=>true) {
    if (!isCurrent() || consumed || Date.now() >= expires) return false;
    let valid = false;
    try {
      valid = await verify({canonical,message,bytes,signature});
    } catch { return false; }
    if (!valid || !isCurrent() || consumed || Date.now() >= expires) return false;
    consumed = true;
    return true;
  }});
}

export function canonicalEnrollmentPolicy({chain,network,owner,destination,guardians,threshold,delayMs,scope},{normalize,validateParticipants}) {
  if (!Array.isArray(guardians) || !Number.isSafeInteger(threshold) ||
      threshold<1 || threshold>guardians.length || typeof delayMs!=='bigint' ||
      delayMs<1n || delayMs>=2n**64n) throw Error('Invalid quorum or inactivity period');
  const normalized=[owner,destination,...guardians].map(address=>normalize(address));
  if (normalized.some(v=>!v)) throw Error('Invalid address');
  const [actor,target,...members]=normalized;
  if (actor===target || members.includes(actor) || new Set(members).size!==members.length)
    throw Error('Invalid owner, destination or duplicate guardian');
  validateParticipants?.({actor,target,members});
  if(scope!==undefined && (scope===null||Array.isArray(scope)||typeof scope!=='object'||
      Object.values(scope).some(v=>typeof v!=='string'))) throw Error('Invalid enrollment scope');
  return Object.freeze({version:1,chain,network,owner:actor,destination:target,
    guardians:Object.freeze(members.sort()),threshold,delayMs:delayMs.toString(),
    ...(scope===undefined?{}:{scope:Object.freeze({...scope})})});
}

export function prepareEnrollmentCore(input,{normalize,requestProof,validateParticipants}) {
  const {origin,chain,network}=input;
  const policy=canonicalEnrollmentPolicy(input,{normalize,validateParticipants});
  const {owner:actor,guardians:members}=policy;
  const policyHash=hashPolicy(JSON.stringify(policy));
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
    async submit(address,signature,isCurrent=()=>true){
      if(!isCurrent() || !active() || !challenges.has(address)) return false;
      if(!await challenges.get(address).consume(signature,isCurrent) || !isCurrent() || !active()) return false;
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
