import {coinType as normalizeCoinType,SUI_TYPE} from './coin-type.mjs';
// Local enrollment proofs bind the exact genesis ID, deployment and amount.
// Same core and challenge envelope as the multichain enrollment workspace.
import {canonicalEnrollmentPolicy,prepareEnrollmentCore,requestProofCore} from './enrollment-core.mjs';
import {verifyPersonalMessageSignature} from '@mysten/sui/verify';
import {isValidSuiAddress,normalizeSuiAddress} from '@mysten/sui/utils';

function normalize(input){
  if(typeof input==='string' && /^0x[0-9a-fA-F]{64}$/.test(input) &&
     !/^0x0+$/.test(input) && isValidSuiAddress(input)) return normalizeSuiAddress(input);
}
function scopedInput({origin,chainIdentifier,packageId,amountMist,coinType,coinId,amountBaseUnits,owner,destination,guardians,threshold,delayMs}){
  if(typeof chainIdentifier!=='string'||! /^[A-Za-z0-9]{1,64}$/.test(chainIdentifier)||
    !normalize(packageId))
    throw Error('Exact local ledger, package and amount required');
  const asset=normalizeCoinType(coinType);
  const positive=x=>typeof x==='bigint'&&x>0n&&x<2n**64n;
  let scope;
  if(asset===SUI_TYPE){
    if(coinId!==undefined||amountBaseUnits!==undefined||!positive(amountMist))throw Error('Exact SUI amount required');
    scope={packageId:normalize(packageId),amountMist:String(amountMist)};
  }else{
    if(amountMist!==undefined||!normalize(coinId)||!positive(amountBaseUnits))throw Error('Exact owned coin and base units required');
    scope={packageId:normalize(packageId),coinType:asset,coinId:normalize(coinId),amountBaseUnits:String(amountBaseUnits)};
  }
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
