import {reviewEnrollmentChallenge} from './enrollment-exchange.mjs';
import {serializeOwsSuiSignature} from './ows-signature.mjs';
import {verifyPersonalMessageSignature} from '@mysten/sui/verify';
import {toHex} from '@mysten/sui/utils';
const utf8=new TextEncoder();

// Exact proof challenge and independent signer public response only. This is
// an enrollment key proof, never a transaction or recovery authorization.
export async function acceptExternalEnrollmentProof(session,scope,account,encoded,isCurrent=()=>true){
  if(typeof encoded!=='string'||encoded.length>131072||!isCurrent()||!session.status().active)return false;
  try{
    const response=JSON.parse(encoded),message=session.message(account);
    if(response?.format!=='ows-1.4.5'||response.account!==account||response.message!==message||
      Object.keys(response).sort().join(',')!=='account,format,message,publicKeyHex,rawSignatureHex')return false;
    reviewEnrollmentChallenge(message,{...scope,account});
    const sig=serializeOwsSuiSignature({address:account,publicKeyHex:response.publicKeyHex,rawSignatureHex:response.rawSignatureHex});
    const key=await verifyPersonalMessageSignature(utf8.encode(message),sig,{address:account,offline:true});
    if(key.toSuiAddress()!==account||!isCurrent())return false;
    return session.submit(account,sig,isCurrent);
  }catch{return false;}
}
export function mountExternalEnrollmentProof(host,session,scope,onVerified){
  host.innerHTML=`<h4>External enrollment key proofs (OWS 1.4.5)</h4>
    <p>Review each participant's exact challenge. Send it privately to that participant, then import only the signed public response. No key or recovery phrase is required.</p>
    <label>Proof participant<select></select></label>
    <label>External enrollment challenge<textarea readonly spellcheck="false"></textarea></label>
    <label>Challenge UTF-8 in hex<textarea readonly spellcheck="false"></textarea></label>
    <p>Use OWS personal-message signing with hex encoding on sui:localnet, not transaction signing. The known Ed25519 public key must match the participant.</p>
    <pre></pre>
    <label>External signed enrollment JSON<textarea spellcheck="false" autocomplete="off"></textarea></label>
    <button type="button">Import external key proof</button><output role="status"></output>`;
  const select=host.querySelector('select'),[challenge,hex,output]=host.querySelectorAll('textarea'),format=host.querySelector('pre'),
    button=host.querySelector('button'),status=host.querySelector('output');
  for(const address of [session.policy.owner,...session.policy.guardians]){
    const item=document.createElement('option');item.value=address;item.textContent=(address===session.policy.owner?'Owner · ':'Guardian · ')+address;select.append(item);
  }
  let closed=false,revision=0;
  function update(){
    revision++;output.value='';status.textContent='';
    if(closed||!session.status().active){button.disabled=true;return;}
    const message=session.message(select.value);challenge.value=message;hex.value=toHex(utf8.encode(message));
    format.textContent=JSON.stringify({format:'ows-1.4.5',account:select.value,message,publicKeyHex:'<32-byte public key in hex>',rawSignatureHex:'<64-byte signature in hex>'},null,2);
    button.disabled=false;
  }
  select.onchange=update;
  button.onclick=async e=>{
    if(!e.isTrusted||closed||button.disabled)return;
    button.disabled=true;const current=revision,actor=select.value;
    const active=()=>!closed&&current===revision;
    const accepted=await acceptExternalEnrollmentProof(session,scope,actor,output.value,active);
    if(!active())return;
    button.disabled=false;
    status.textContent=accepted?'External key proof verified. No transaction sent.':'External key proof rejected. Check signer, scope and expiration.';
    if(accepted){output.value='';onVerified();}
  };
  update();
  return ()=>{closed=true;revision++;host.replaceChildren();};
}
