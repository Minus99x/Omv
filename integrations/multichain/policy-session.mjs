// Shared enrollment preparation; chain-specific address and participant checks.
import {prepareEnrollmentCore} from '../sui/enrollment-core.mjs';
import {checkDestinations} from './destinations.mjs';
import {requestProof} from './enrollment.mjs';
import {cardanoPaymentKey} from './utxo-proof.mjs';
export function prepareEnrollment(input){
  const {chain}=input;
  return prepareEnrollmentCore(input,{
    normalize:address=>checkDestinations([{chain,address}])[0].canonical,
    requestProof,
    validateParticipants:({actor,target,members})=>{
      if(chain==='cardano'){
        // Distinct base addresses can share one payment key. Do not count it twice.
        const keys=[actor,...members].map(cardanoPaymentKey);
        if(keys.some(k=>!k)||new Set(keys).size!==keys.length||cardanoPaymentKey(target)===keys[0])
          throw Error('Distinct Cardano payment keys required');
      }
    }
  });
}
