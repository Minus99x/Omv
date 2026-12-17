import {vaultAction} from '../sui/vault-actions.mjs';

// Take the immutable participant policy from a locally verified session.
// Amount and package are separate wallet-review inputs, outside the key proofs.
export function prepareSuiEnrollment(session,{account,policyHash,packageId,amountMist}){
  const policy=session.policy;
  const unsigned=vaultAction(packageId,account,{kind:'enroll',amountMist,
    destination:policy.destination,guardians:policy.guardians,
    delayMs:BigInt(policy.delayMs),threshold:BigInt(policy.threshold)});
  const verified=session.takeForReview({chain:'sui',network:'localnet',owner:account,policyHash});
  if (verified!==policy) throw Error('Enrollment session changed');
  return unsigned;
}
