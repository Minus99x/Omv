// App-layer participant consent, not a new TVM authorization constraint.
// All cryptographic proofs and unsigned transaction encoding reuse existing SDK paths.
import {createHash} from 'node:crypto';
import {prepareEnrollment} from '../policy-session.mjs';
import {tronPolicyClient} from './client.mjs';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function exactScope({genesisId,artifact,amountSun}){
 if(!/^[a-f0-9]{64}$/.test(genesisId)||!artifact?.bytecode||!Array.isArray(artifact.abi)||
    typeof amountSun!=='bigint'||amountSun<1n||amountSun>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Invalid local enrollment scope');
 return {network:'tron-local:'+genesisId,scope:{amountSun:String(amountSun),
  bytecodeSha:digest(Buffer.from(artifact.bytecode,'hex')),abiSha:digest(JSON.stringify(artifact.abi))}};
}
export function createTronEnrollment({origin,genesisId,artifact,owner,rescue,guardians,threshold,delaySeconds,amountSun}){
 if(typeof delaySeconds!=='bigint'||delaySeconds<1n||delaySeconds*1000n>=2n**64n)throw Error('Invalid delay');
 return prepareEnrollment({origin,chain:'tron',...exactScope({genesisId,artifact,amountSun}),
  owner,destination:rescue,guardians,threshold,delayMs:delaySeconds*1000n});
}
export async function prepareTronEnrollment({session,tron,genesisId,artifact,actor,amountSun,policyHash}){
 const {network,scope}=exactScope({genesisId,artifact,amountSun}),p=session.policy;
 if(p.chain!=='tron'||p.network!==network||p.owner!==actor||session.policyHash!==policyHash||
   Object.keys(scope).some(key=>p.scope?.[key]!==scope[key])||BigInt(p.delayMs)%1000n!==0n)
   throw Error('Enrollment review mismatch');
 const adapter=await tronPolicyClient({tron,genesisId,artifact,owner:p.owner,rescue:p.destination,
   guardians:p.guardians,threshold:p.threshold,delaySeconds:BigInt(p.delayMs)/1000n});
 session.takeForReview({policyHash,chain:'tron',network,owner:actor});
 return adapter.enroll(actor,amountSun);
}
