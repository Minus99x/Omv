import {mountVaultPanel} from './vault-panel.mjs';
import {mountWalletConsent} from './wallet-consent.mjs';
import {localSubmission,mountLocalSubmission} from './local-submission.mjs';
import {showClosure} from './recovery-receipt.mjs';
import {prepareSuiEnrollment} from './sui-enrollment-transaction.mjs';
import {snapshotSelection} from './wallet-account.mjs';

// Mount one panel for the explicitly connected disposable wallet account.
// No auto-connect, auto-sign, auto-submit or RPC selection.
export function mountLocalVaultWorkflow({panelHost,consentHost,submitHost,receiptHost,selection,packageId,client,chainIdentifier,enrollmentSession,allowEnrollment=Boolean(enrollmentSession),onEnrollmentConsumed}){
  if(new Set([panelHost,consentHost,submitHost,receiptHost]).size!==4||!chainIdentifier||client.network!=='localnet')
    throw Error('Separate hosts and disposable ledger required');
  if(allowEnrollment&&!enrollmentSession)throw Error('Verified enrollment session required');
  selection=snapshotSelection(selection);
  let closeConsent,closeSubmission,revision=0;
  const clear=()=>{
    revision++;
    closeConsent?.();closeSubmission?.();
    closeConsent=closeSubmission=undefined;
    receiptHost.replaceChildren();
  };
  const dispose=mountVaultPanel(panelHost,{packageId,account:selection.identity.address,client,chainIdentifier,
    onInvalidate:clear,allowEnrollment,
    ...(enrollmentSession?{enrollmentPolicy:enrollmentSession.policy}:{}),
    ...(enrollmentSession?{prepareEnrollment(action){
      const p=enrollmentSession.policy, selected=[...action.guardians].sort();
      if(action.destination!==p.destination||action.threshold!==BigInt(p.threshold)||
        action.delayMs!==BigInt(p.delayMs)||selected.length!==p.guardians.length||
        selected.some((key,i)=>key!==p.guardians[i]))throw Error('Form differs from verified enrollment');
      const transaction=prepareSuiEnrollment(enrollmentSession,{account:selection.identity.address,chainIdentifier,
        packageId,amountMist:action.amountMist,policyHash:enrollmentSession.policyHash});
      onEnrollmentConsumed?.();
      return transaction;
    }}:{}),
    review(review){
      const current=revision;
      closeConsent=mountWalletConsent(consentHost,selection,review,payload=>{
        if(current!==revision)return;
        const submission=localSubmission({client,request:review.request,payload});
        closeSubmission=mountLocalSubmission(submitHost,submission,async receipt=>{
          if(current!==revision)return;
          if(['recover','cancel'].includes(review.kind))
            await showClosure(receiptHost,client,chainIdentifier,receipt.digest,review.state,review.kind);
        });
      });
    }
  });
  return ()=>{dispose();clear();};
}
