import {reviewEnrollmentChallenge,signEnrollmentChallenge,importEnrollmentProof} from './enrollment-exchange.mjs';

export function mountEnrollmentExchange(host,{scope,getSession,getSelection,onVerified}){
  host.innerHTML=`<h3>Exchange enrollment key proofs</h3>
    <p>Share a challenge with the selected guardian through a separate trusted channel. No transaction is signed or sent.</p>
    <label>Guardian challenge address<input id="exchange-address" spellcheck="false"></label>
    <button type="button" id="exchange-export">Export guardian challenge</button>
    <label>Challenge to share<textarea id="exchange-out" readonly spellcheck="false"></textarea></label>
    <label>Guardian signed response<textarea id="exchange-import" spellcheck="false"></textarea></label>
    <button type="button" id="exchange-accept">Import guardian proof</button>
    <output id="exchange-owner-status" role="status"></output>
    <h4>Review a received challenge</h4>
    <label>Received challenge<textarea id="exchange-received" spellcheck="false"></textarea></label>
    <button type="button" id="exchange-review">Review received challenge</button>
    <pre id="exchange-details"></pre>
    <button type="button" id="exchange-sign" disabled>Sign received key proof</button>
    <label>Signed response to return<textarea id="exchange-response" readonly spellcheck="false"></textarea></label>
    <output id="exchange-wallet-status" role="status"></output>`;
  const $=id=>host.querySelector('#exchange-'+id);
  let reviewed,revision=0,closed=false,busy=false,importing=false;
  const ownerSession=()=>{
    const s=getSession(),selected=getSelection();
    return s?.status().active&&selected?.identity.address===s.policy.owner?s:null;
  };
  function refresh(){
    const owner=!!ownerSession();
    $('export').disabled=!owner;$('accept').disabled=!owner||importing;
    $('review').disabled=!getSelection()||busy;
    $('sign').disabled=!reviewed||busy||reviewed.expires<=Date.now();
  }
  function resetReview(){
    revision++;reviewed=undefined;busy=false;$('details').textContent='';$('response').value='';
    $('wallet-status').textContent='';refresh();
  }
  function reset(){
    resetReview();$('out').value='';$('import').value='';$('received').value='';
    $('owner-status').textContent='';refresh();
  }
  $('address').oninput=()=>{$('out').value='';};
  $('received').oninput=resetReview;
  $('export').onclick=e=>{
    if(!e.isTrusted||closed)return;
    $('out').value='';
    try{
      const s=ownerSession(),guardian=$('address').value.trim();
      if(!s?.policy.guardians.includes(guardian))throw Error('Not an enrolled guardian');
      $('out').value=s.message(guardian);
      $('owner-status').textContent='Challenge exported. No transaction sent.';
    }catch{$('owner-status').textContent='Select an active owner session and an enrolled guardian.';}
  };
  $('accept').onclick=async e=>{
    if(!e.isTrusted||closed||importing)return;
    const s=ownerSession();if(!s)return;
    importing=true;refresh();
    const current=revision;
    const ok=await importEnrollmentProof(s,$('import').value,()=>!closed&&current===revision&&s===ownerSession());
    importing=false;
    if(closed)return;
    if(current===revision&&s===ownerSession()){
      $('owner-status').textContent=ok?'Guardian proof imported. No transaction sent.':'Guardian proof rejected. Check the originating session, participant and expiration.';
      if(ok)$('import').value='';
    }
    if(ok&&s===getSession())onVerified();
    refresh();
  };
  $('review').onclick=e=>{
    if(!e.isTrusted||closed)return;
    resetReview();
    try{
      const selected=getSelection();
      reviewed=reviewEnrollmentChallenge($('received').value,{...scope,account:selected?.identity.address});
      $('details').textContent=reviewed.message;
      $('wallet-status').textContent='Review the full policy and signing role before requesting the wallet proof.';
    }catch{$('wallet-status').textContent='Challenge rejected. Check scope, policy, account and expiration.';}
    refresh();
  };
  $('sign').onclick=async e=>{
    if(!e.isTrusted||closed||!reviewed||busy)return;
    const current=++revision,selection=getSelection(),message=reviewed.message;
    busy=true;refresh();$('wallet-status').textContent='Waiting for wallet…';
    try{
      const response=await signEnrollmentChallenge(selection,message,scope);
      if(closed||current!==revision||getSelection()!==selection)return;
      $('response').value=response;reviewed=undefined;
      $('wallet-status').textContent='Signed response ready to return. No transaction sent.';
    }catch{
      if(!closed&&current===revision)$('wallet-status').textContent='Proof not signed or not accepted.';
    }finally{
      if(!closed&&current===revision){busy=false;refresh();}
    }
  };
  refresh();
  return {refresh,reset,dispose(){closed=true;revision++;host.replaceChildren();}};
}
