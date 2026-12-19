import {Transaction} from '@mysten/sui/transactions';
import {fromBase64,toBase64} from '@mysten/sui/utils';
import {verifyTransactionSignature} from '@mysten/sui/verify';

// Separate submission from wallet consent. Only an exact, signed, localnet
// review can be sent, and only once per submission object.
export function localSubmission({client,request,payload}) {
  if(client.network!=='localnet'||!request?.chainIdentifier||!request.digest||
    !request.account||!request.bytes||payload?.signatures?.length!==1||
    toBase64(payload.transaction)!==request.bytes) throw Error('Signed review mismatch');
  const {chainIdentifier,digest,account,bytes}=request;
  const signature=payload.signatures[0];
  let phase='ready';
  async function checkChain(){
    if((await client.getChainIdentifier()).chainIdentifier!==chainIdentifier) throw Error('Unexpected ledger');
  }
  return Object.freeze({digest,chainIdentifier,account,
    status:()=>phase,
    cancel(){if(phase==='ready'||phase==='checking')phase='cancelled';},
    async submit(){
      if(phase!=='ready') throw Error('Submission closed');
      phase='checking';
      try {
        const transaction=fromBase64(bytes);
        const tx=Transaction.from(transaction);
        if(tx.getData().sender!==account||await tx.getDigest()!==digest)throw Error('Review digest mismatch');
        await verifyTransactionSignature(transaction,signature,{address:account,offline:true});
        await checkChain();
        if(phase!=='checking')throw Error('Submission cancelled');
        phase='submitted';
        // Once sent, a timeout is indeterminate, not a safe automatic retry.
        await client.executeTransaction({transaction,signatures:[signature]});
        await client.waitForTransaction({digest});
        const result=await client.getTransaction({digest,include:{effects:true}});
        await checkChain();
        const record=result[result.$kind];
        if(result.$kind!=='Transaction'||record?.digest!==digest||record.effects?.transactionDigest!==digest||
          !record.status?.success||!record.effects.status?.success)throw Error('Transaction not confirmed successful');
        phase='confirmed';
        return record;
      } catch(error) {
        if(phase==='submitted')phase='check-ledger';
        else if(phase!=='cancelled')phase='closed';
        throw error;
      }
    }
  });
}

// Direct trusted click is required even after wallet signing.
export function mountLocalSubmission(host,submission,onConfirmed){
  const section=document.createElement('section'),button=document.createElement('button');
  const review=document.createElement('p'),status=document.createElement('output');
  section.style.cssText='font:15px/1.5 system-ui;background:#f4f8f7;color:#152f3a;padding:18px;border-radius:14px;overflow-wrap:anywhere';
  button.type='button';button.textContent='Submit signed local transaction';
  review.textContent='Local ledger '+submission.chainIdentifier+' · Transaction '+submission.digest;
  status.setAttribute('role','status');status.style.display='block';status.textContent='Signed. Not submitted.';
  section.append(review,button,status);host.replaceChildren(section);
  button.onclick=async event=>{
    if(!event.isTrusted||button.disabled)return;
    button.disabled=true;status.textContent='Submitting and checking confirmation…';
    let receipt;
    try{receipt=await submission.submit();}
    catch{status.textContent=submission.status()==='check-ledger'?
      'Outcome uncertain or unsuccessful. Check this digest before any retry.':'Submission closed without sending.';return;}
    status.textContent='Local transaction confirmed.';
    try{await onConfirmed?.(receipt);}catch{status.textContent='Transaction confirmed, but closure verification failed. Check the receipt.';}
  };
  return ()=>{submission.cancel();button.disabled=true;section.remove();};
}
