import {vaultAction} from './vault-actions.mjs';

// Take the immutable participant policy from a verified enrollment session.
// The legacy generic localnet session still reviews package and amount at
// transaction signing; new scoped sessions bind both in every key proof.
export function prepareSuiEnrollment(session,{account,policyHash,packageId,amountMist,chainIdentifier}){
  const policy=session.policy;
  const network=chainIdentifier?'localnet:'+chainIdentifier:'localnet';
  if(policy.scope){
    if(!chainIdentifier||policy.scope.packageId!==packageId||policy.scope.amountMist!==String(amountMist))
      throw Error('Enrollment scope mismatch');
  }else if(chainIdentifier)throw Error('Genesis-bound enrollment session required');
  const unsigned=vaultAction(packageId,account,{kind:'enroll',amountMist,
    destination:policy.destination,guardians:policy.guardians,
    delayMs:BigInt(policy.delayMs),threshold:BigInt(policy.threshold)});
  const verified=session.takeForReview({chain:'sui',network,owner:account,policyHash});
  if(verified!==policy)throw Error('Enrollment session changed');
  return unsigned;
}
