// Local enrollment proofs bind the exact genesis ID, deployment and amount.
// Same core and challenge envelope as the multichain enrollment workspace.
import {canonicalEnrollmentPolicy,prepareEnrollmentCore,requestProofCore} from './enrollment-core.mjs';
import {verifyPersonalMessageSignature} from '@mysten/sui/verify';
import {isValidSuiAddress,normalizeSuiAddress} from '@mysten/sui/utils';

function normalize(input){
  if(typeof input==='string' && /^0x[0-9a-fA-F]{64}$/.test(input) &&
     !/^0x0+$/.test(input) && isValidSuiAddress(input)) return normalizeSuiAddress(input);
}
function scopedInput({origin,chainIdentifier,packageId,amountMist,owner,destination,guardians,threshold,delayMs}){
  if(typeof chainIdentifier!=='string'||! /^[A-Za-z0-9]{1,64}$/.test(chainIdentifier)||
    !normalize(packageId)||typeof amountMist!=='bigint'||amountMist<1n||amountMist>=2n**64n)
    throw Error('Exact local ledger, package and amount required');
  const scope={packageId:normalize(packageId),amountMist:amountMist.toString()};
  return {origin,chain:'sui',network:'localnet:'+chainIdentifier,owner,destination,guardians,threshold,delayMs,scope};
}
export const localSuiEnrollmentPolicy=input=>canonicalEnrollmentPolicy(scopedInput(input),{normalize});
export function createLocalSuiEnrollment(input){
  return prepareEnrollmentCore(scopedInput(input),{
    normalize,
    requestProof:({address,...fields})=>requestProofCore({...fields,canonical:address,allowLoopback:true},async({bytes,signature,canonical})=>{
      const key=await verifyPersonalMessageSignature(bytes,signature,{address:canonical,offline:true});
      return key.toSuiAddress()===canonical;
    })
  });
}
