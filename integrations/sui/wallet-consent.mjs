import {approveLocalReview} from './local-wallet.mjs';
import {snapshotSelection} from './wallet-account.mjs';

// Render separately from the editable form. Signing never submits to the network.
export function mountWalletConsent(host,selection,{request,details},onSigned) {
  selection=snapshotSelection(selection);
  if(!request || typeof onSigned!=='function' || request.account!==selection.identity.address)
    throw Error('Missing matching review');
  const root=host.shadowRoot ?? host.attachShadow({mode:'open'});
  root.querySelector('[data-cancel]')?.click();
  root.innerHTML=`<style>
    section{font:15px/1.5 system-ui;background:#f4f8f7;color:#152f3a;padding:18px;border-radius:14px}
    pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.6 monospace}
    button{border:1px solid #075e53;color:#075e53;background:white;border-radius:8px;padding:12px;margin:4px}
    button:first-of-type{background:#075e53;color:white}button:disabled{opacity:.45}
    output{display:block;margin-top:10px}</style>
    <section><strong>Review local Sui transaction</strong><pre></pre>
    <button type="button">Request signature</button><button type="button" data-cancel>Decline</button>
    <output role="status">No signature requested.</output></section>`;
  const [approve,decline]=root.querySelectorAll('button');
  const status=root.querySelector('output');
  root.querySelector('pre').textContent=[details,'Network    '+request.chainIdentifier,
    'Wallet    '+request.account,'Digest    '+request.digest].join('\n');
  let closed=false;
  function close(message){
    closed=true;
    approve.disabled=decline.disabled=true;
    request.cancel();
    status.textContent=message;
  }
  decline.onclick=()=>close('Review cancelled.');
  approve.onclick=async event=>{
    if(closed || approve.disabled || !event.isTrusted) return;
    approve.disabled=true;
    status.textContent='Waiting for wallet confirmation…';
    try {
      const payload=await approveLocalReview(selection,request);
      if(closed) return;
      close('Signature verified. No transaction sent.');
      onSigned(payload);
    } catch {
      if(!closed) close('Signature unavailable. Prepare a new review.');
    }
  };
  return ()=>{if(!closed)close('Review closed.');if(root.contains(approve))root.replaceChildren();};
}

// Pass the returned function as the vault panel's review callback.
export function walletReviewer(host,selection,onSigned){
  return review=>mountWalletConsent(host,selection,review,onSigned);
}
