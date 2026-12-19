import {fromBase64,toHex} from '@mysten/sui/utils';
import {acceptSuiCliReview} from './cli-review.mjs';

// The user retains the signer entirely outside the app. Only exact public
// BCS and a signed JSON object cross this UI boundary.
export function mountCliConsent(host,{request,details},onSigned){
  if(!request||typeof onSigned!=='function'||!/^0x[a-f0-9]{64}$/.test(request.account))
    throw Error('Missing matching detached review');
  const root=host.shadowRoot??host.attachShadow({mode:'open'});
  root.innerHTML=`<style>
    section{font:15px/1.5 system-ui;background:#f4f8f7;color:#152f3a;padding:18px;border-radius:14px}
    pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.6 monospace}
    label{display:block;margin-top:8px}textarea{box-sizing:border-box;width:100%;font:13px monospace}
    button{margin:4px;padding:10px;border:1px solid #075e53;border-radius:8px;color:#075e53;background:white}
    button:disabled{opacity:.45}output{display:block;margin-top:8px}</style>
    <section><strong>Review for external Sui CLI signing</strong><pre></pre>
    <label>Reviewed BCS transaction<textarea rows="3" readonly spellcheck="false"></textarea></label>
    <label>Offline Sui CLI command<textarea rows="3" readonly spellcheck="false"></textarea></label>
    <p>Run this command in your own Sui CLI. Paste only signed public JSON, never a private key or recovery phrase.</p>
    <details><summary>Open Wallet Standard (OWS) 1.4.5</summary>
    <label>Reviewed transaction hex<textarea rows="3" readonly spellcheck="false"></textarea></label>
    <p>Use your own offline OWS wallet to sign the transaction hex for sui:localnet. Import JSON with the following public fields. The signer public key must already be known; do not export a secret to obtain it.</p><pre data-ows-format></pre></details>
    <label>Signed CLI JSON<textarea rows="4" spellcheck="false" autocomplete="off"></textarea></label>
    <button type="button">Verify imported CLI signature</button><button type="button">Decline CLI review</button>
    <output role="status">Not signed or submitted.</output></section>`;
  const [bcs,command,hex,input]=root.querySelectorAll('textarea');
  const [approve,decline]=root.querySelectorAll('button'),status=root.querySelector('output');
  root.querySelector('pre').textContent=[details,'Ledger    '+request.chainIdentifier,'Digest    '+request.digest].join('\n');
  bcs.value=request.bytes;
  command.value='sui keytool --json sign --address '+request.account+' --data '+request.bytes;
  hex.value=toHex(fromBase64(request.bytes));
  root.querySelector('[data-ows-format]').textContent=JSON.stringify({format:'ows-1.4.5',suiAddress:request.account,
    rawTxData:request.bytes,publicKeyHex:'<32-byte public Ed25519 key in hex>',rawSignatureHex:'<64-byte OWS signature in hex>'},null,2);
  let closed=false;
  const close=message=>{closed=true;request.cancel();approve.disabled=decline.disabled=input.disabled=true;input.value='';status.textContent=message;};
  decline.onclick=e=>{if(e.isTrusted&&!closed)close('CLI review cancelled.');};
  approve.onclick=async e=>{
    if(!e.isTrusted||closed||approve.disabled)return;
    approve.disabled=true;input.disabled=true;
    try{
      const payload=await acceptSuiCliReview(request,input.value);
      if(closed)return;
      close('CLI signature verified. No transaction sent.');
      onSigned(payload);
    }catch{if(!closed)close('CLI signature rejected. Prepare a new review.');}
  };
  return ()=>{if(!closed)close('CLI review closed.');if(root.contains(approve))root.replaceChildren();};
}
