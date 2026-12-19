import {coinType as normalizeCoinType,SUI_TYPE} from './coin-type.mjs';
import {readOwnedAssetCoin} from './vault-state.mjs';
import {vaultAction} from './vault-actions.mjs';

// Take the immutable participant policy from a verified enrollment session.
// The legacy generic localnet session still reviews package and amount at
// transaction signing; new scoped sessions bind both in every key proof.
export function prepareSuiEnrollment(session,{account,policyHash,packageId,amountMist,chainIdentifier}){
  const policy=session.policy;
  const network=chainIdentifier?'localnet:'+chainIdentifier:'localnet';
  if(policy.scope){
    if(policy.scope.coinType||!chainIdentifier||policy.scope.packageId!==packageId||policy.scope.amountMist!==String(amountMist))
      throw Error('Enrollment scope mismatch');
  }else if(chainIdentifier)throw Error('Genesis-bound enrollment session required');
  const unsigned=vaultAction(packageId,account,{kind:'enroll',amountMist,
    destination:policy.destination,guardians:policy.guardians,
    delayMs:BigInt(policy.delayMs),threshold:BigInt(policy.threshold)});
  const verified=session.takeForReview({chain:'sui',network,owner:account,policyHash});
  if(verified!==policy)throw Error('Enrollment session changed');
  return unsigned;
}

// Bind the whole input coin's native identity and quantity to the signed
// participant policy, then to its current immutable transaction reference.
export async function prepareSuiAssetEnrollment(session,{account,policyHash,packageId,chainIdentifier,coinType,coinId,amountBaseUnits,client}){
  const p=session.policy,asset=normalizeCoinType(coinType);
  if(asset===SUI_TYPE||!chainIdentifier||p.scope?.packageId!==packageId||
    p.scope.coinType!==asset||p.scope.coinId!==coinId||p.scope.amountBaseUnits!==String(amountBaseUnits)||
    p.network!=='localnet:'+chainIdentifier||p.owner!==account||session.policyHash!==policyHash||
    !session.status().allKeysVerified)throw Error('Enrollment scope mismatch or incomplete proofs');
  const coinRef=await readOwnedAssetCoin(client,{chainIdentifier,owner:account,id:coinId,type:asset,amount:amountBaseUnits});
  const unsigned=vaultAction(packageId,account,{kind:'enroll',coinType:asset,coinRef,amountBaseUnits,
    destination:p.destination,guardians:p.guardians,delayMs:BigInt(p.delayMs),threshold:BigInt(p.threshold)});
  if(session.takeForReview({chain:'sui',network:p.network,owner:account,policyHash})!==p)
    throw Error('Enrollment session changed');
  return unsigned;
}
