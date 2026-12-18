import {SUI_LOCALNET_CHAIN as chain,SuiSignPersonalMessage} from '@mysten/wallet-standard';
import {toBase64} from '@mysten/sui/utils';

// Call only after displaying the exact challenge in a trusted user gesture.
// session is the trusted local proof service interface, not a private key.
export async function approveEnrollmentProof({wallet,account},session){
  const connected=()=>wallet.accounts.includes(account)&&wallet.chains.includes(chain)&&
    account.chains.includes(chain)&&account.features.includes(SuiSignPersonalMessage)&&
    typeof wallet.features[SuiSignPersonalMessage]?.signPersonalMessage==='function';
  if(!connected()) throw Error('Connect an eligible localnet wallet');
  const message=new TextEncoder().encode(session.message(account.address));
  const expected=toBase64(message);
  const response=await wallet.features[SuiSignPersonalMessage].signPersonalMessage({account,chain,message});
  if(!connected()||response.bytes!==expected)throw Error('Wallet account or message changed');
  if(!await session.submit(account.address,response.signature))throw Error('Enrollment proof rejected');
  return session.status();
}

export function mountEnrollmentProof(host,selection,session,onVerified){
  const section=document.createElement('section'),challenge=document.createElement('pre'),
    button=document.createElement('button'),status=document.createElement('output');
  challenge.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';
  challenge.textContent=session.message(selection.account.address);
  button.type='button';button.textContent='Sign enrollment key proof';
  status.setAttribute('role','status');status.style.display='block';
  section.append(challenge,button,status);host.replaceChildren(section);
  let disposed=false;
  button.onclick=async event=>{
    if(!event.isTrusted||button.disabled||disposed)return;
    button.disabled=true;status.textContent='Waiting for wallet…';
    try{
      const proof=await approveEnrollmentProof(selection,session);
      if(disposed)return;
      status.textContent='Enrollment key proof verified. No transaction sent.';
      await onVerified?.(proof);
    }catch{
      if(disposed)return;
      status.textContent='Proof not accepted. Check the wallet and enrollment session.';
      button.disabled=!session.status().active;
    }
  };
  return ()=>{disposed=true;button.disabled=true;section.remove();};
}
