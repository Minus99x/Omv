import {mountCliConsent} from './cli-consent.mjs';
import {mountVaultPanel} from './vault-panel.mjs';
import {mountWalletConsent} from './wallet-consent.mjs';
import {localSubmission,mountLocalSubmission} from './local-submission.mjs';
import {showClosure} from './recovery-receipt.mjs';
import {prepareSuiEnrollment,prepareSuiAssetEnrollment} from './sui-enrollment-transaction.mjs';
import {snapshotSelection} from './wallet-account.mjs';

// Mount one panel for the explicitly connected disposable wallet account.
// No auto-connect, auto-sign, auto-submit or RPC selection.
export function mountLocalVaultWorkflow({panelHost,consentHost,submitHost,receiptHost,selection,detachedAccount,packageId,client,chainIdentifier,enrollmentSession,allowEnrollment=Boolean(enrollmentSession),onEnrollmentConsumed}){
  if(new Set([panelHost,consentHost,submitHost,receiptHost]).size!==4||!chainIdentifier||client.network!=='localnet')
    throw Error('Separate hosts and disposable ledger required');
  if(allowEnrollment&&!enrollmentSession?.status().allKeysVerified)throw Error('Verified enrollment session required');
  if(detachedAccount){if(selection||!/^0x[a-f0-9]{64}$/.test(detachedAccount)||/^0x0+$/.test(detachedAccount))throw Error('Invalid detached account');}
  else selection=snapshotSelection(selection);
  const account=detachedAccount??selection.identity.address;
  if(allowEnrollment&&enrollmentSession.policy.owner!==account)throw Error('Enrollment owner mismatch');
  let closeConsent,closeSubmission,revision=0;
  const clear=()=>{
    revision++;
    closeConsent?.();closeSubmission?.();
    closeConsent=closeSubmission=undefined;
    receiptHost.replaceChildren();
  };
  const dispose=mountVaultPanel(panelHost,{packageId,account,client,chainIdentifier,
    onInvalidate:clear,allowEnrollment,
    ...(enrollmentSession?{enrollmentPolicy:enrollmentSession.policy}:{}),
    ...(enrollmentSession?{async prepareEnrollment(action){
      const p=enrollmentSession.policy, selected=[...action.guardians].sort();
      if(action.destination!==p.destination||action.threshold!==BigInt(p.threshold)||
        action.delayMs!==BigInt(p.delayMs)||selected.length!==p.guardians.length||
        selected.some((key,i)=>key!==p.guardians[i]))throw Error('Form differs from verified enrollment');
      const args={account,chainIdentifier,packageId,policyHash:enrollmentSession.policyHash};
      const transaction=p.scope.coinType
        ?await prepareSuiAssetEnrollment(enrollmentSession,{...args,client,coinType:action.coinType,coinId:action.coinId,amountBaseUnits:action.amountBaseUnits})
        :prepareSuiEnrollment(enrollmentSession,{...args,amountMist:action.amountMist});
      onEnrollmentConsumed?.();
      return transaction;
    }}:{}),
    review(review){
      const current=revision;
      const onSigned=payload=>{
        if(current!==revision)return;
        const submission=localSubmission({client,request:review.request,payload});
        closeSubmission=mountLocalSubmission(submitHost,submission,async receipt=>{
          if(current!==revision)return;
          if(['recover','cancel'].includes(review.kind))
            await showClosure(receiptHost,client,chainIdentifier,receipt.digest,review.state,review.kind);
        });
      };
      closeConsent=detachedAccount?mountCliConsent(consentHost,review,onSigned):mountWalletConsent(consentHost,selection,review,onSigned);
    }
  });
  return ()=>{dispose();clear();};
}
