import {listOwnedAssetCoins} from './owned-coins.mjs';
import {parseLocalDelay} from './delay.mjs';
import {getWallets,SUI_LOCALNET_CHAIN as chain,SuiSignTransaction,SuiSignPersonalMessage} from '@mysten/wallet-standard';
import {createLocalSuiEnrollment} from './sui-enrollment-session.mjs';
import {mountEnrollmentProof} from './enrollment-wallet.mjs';
import {mountLocalVaultWorkflow} from './local-workflow.mjs';
import {localAccounts} from './local-wallet.mjs';
import {currentWalletAccount} from './wallet-account.mjs';
import {readHistoricalClosure,renderClosure} from './recovery-receipt.mjs';
import {mountExternalEnrollmentProof} from './external-enrollment-proof.mjs';
import {mountEnrollmentExchange} from './enrollment-exchange-ui.mjs';

const connect='standard:connect',events='standard:events';
const capable=wallet=>wallet.chains.includes(chain)&&
  typeof wallet.features[connect]?.connect==='function'&&typeof wallet.features[events]?.on==='function'&&
  typeof wallet.features[SuiSignTransaction]?.signTransaction==='function';
const proofCapable=selection=>!!currentWalletAccount(selection,SuiSignPersonalMessage,'signPersonalMessage');

// Actual Wallet Standard discovery/connection; network and deployment originate
// only from a trusted host. There is no automatic signer, RPC or provider choice.
export async function mountRecoveryApp(host,{client,packageId,chainIdentifier,registry=getWallets()}){
  if(client.network!=='localnet'||(await client.getChainIdentifier()).chainIdentifier!==chainIdentifier)
    throw Error('Expected exact disposable localnet');
  const root=host.shadowRoot??host.attachShadow({mode:'open'});
  root.innerHTML=`<style>
    :host{font:15px/1.5 system-ui;color:#152f3a}section{max-width:680px;margin:12px 0;padding:16px;border:1px solid #cdded9;border-radius:14px;overflow-wrap:anywhere}
    label{display:block;margin-top:8px}input,textarea,select,button{font:inherit;padding:8px;max-width:100%;box-sizing:border-box}input,textarea{width:100%}
    button{margin:5px;border:1px solid #075e53;border-radius:8px;color:#075e53;background:#fff;cursor:pointer}button:disabled{opacity:.5}
    output{display:block;white-space:pre-wrap}h2,h3{margin:0 0 8px}pre{white-space:pre-wrap;overflow-wrap:anywhere}
  </style>
  <header><h2>OmegaVault recovery</h2><small>Disposable Sui localnet only</small></header>
  <section><h3>Connect and select a wallet</h3><div id="providers"></div><div id="accounts"></div><output id="selected">No account selected.</output><button type="button" id="disconnect" hidden>Disconnect selected wallet</button></section>
  <section><h3>New recovery enrollment</h3><form id="policy">
    <label><span id="amount-unit">Amount in MIST</span><input name="amount" required pattern="[0-9]+"></label>
    <label>Non-SUI coin type (optional)<input name="coinType" spellcheck="false" placeholder="0x…::module::COIN"></label>
    <label>Whole owned coin ID (required for non-SUI)<input name="coinId" spellcheck="false"></label>
    <button type="button" id="find-coins">Find owned coins of this type</button><output id="coin-status" role="status"></output><div id="coin-choices"></div>
    <label>Fixed rescue address<input name="destination" required></label>
    <label>Guardian addresses, one per line<textarea name="guardians" required></textarea></label>
    <label>Required approvals<input name="threshold" required pattern="[0-9]+"></label>
    <label>Inactivity period<input name="days" required pattern="[0-9]+"></label>
    <label>Inactivity unit<select name="delayUnit"><option value="days">Days</option><option value="seconds">Seconds (localnet)</option></select></label>
    <label>External owner address (only for external signing)<input name="externalOwner" spellcheck="false" pattern="0x[a-f0-9]{64}"></label>
    <button type="submit">Start owner and guardian proofs</button>
    <button type="submit" id="external-enroll-start">Start external owner and guardian proofs</button></form>
    <button type="button" id="reset">Discard enrollment</button><output id="progress" role="status"></output><div id="proof"></div><div id="external-proof"></div>
  </section><section id="exchange"></section><section><h3>Vault transaction</h3><form id="detached"><label>External CLI signer address<input name="actor" required pattern="0x[a-f0-9]{64}" spellcheck="false"></label><button type="submit">Open external CLI vault actions</button></form><button type="button" id="existing">Open existing vault actions</button>
    <button type="button" id="enroll">Prepare verified enrollment</button><output id="workflow-status"></output>
    <div id="panel"></div><div id="consent"></div><div id="submit"></div><div id="receipt"></div></section>
  <section><h3>Verify a completed vault transaction</h3><form id="historical-receipt">
    <label>Receipt vault ID<input name="vault" required spellcheck="false"></label>
    <label>Receipt transaction digest<input name="digest" required spellcheck="false"></label>
    <button type="submit">Verify historical receipt</button>
  </form><div id="historical-result" role="status"></div></section>`;
  const $=id=>root.getElementById(id),listeners=new Map(),unsubscribers=[];
  let selected,session,externalOwner,externalProof,disposeProof,disposeWorkflow,disposed=false,revision=0;
  const exchange=mountEnrollmentExchange($('exchange'),{scope:{origin:location.origin,chainIdentifier,packageId},
    getSession:()=>session,getSelection:()=>connected()?selected:undefined,onVerified:()=>showProgress()});
  let historicalRevision=0,coinRevision=0;
  const clearCoins=()=>{coinRevision++;$('coin-choices').replaceChildren();$('coin-status').textContent='';};
  $('historical-receipt').oninput=()=>{historicalRevision++;$('historical-result').replaceChildren();};
  $('historical-receipt').onsubmit=async e=>{
    e.preventDefault();if(!e.isTrusted||disposed)return;
    const current=++historicalRevision,form=new FormData(e.currentTarget),view=$('historical-result');
    view.textContent='Checking exact historical object versions…';
    try{
      const result=await readHistoricalClosure(client,chainIdentifier,packageId,
        String(form.get('vault')).trim(),String(form.get('digest')).trim());
      if(!disposed&&historicalRevision===current)renderClosure(view,result);
    }catch{
      if(!disposed&&historicalRevision===current)view.textContent='Historical receipt not confirmed. Check the vault, transaction and ledger history.';
    }
  };
  const clearWorkflow=()=>{disposeWorkflow?.();disposeWorkflow=undefined;$('workflow-status').textContent='';};
  const clearProof=()=>{disposeProof?.();disposeProof=undefined;externalProof?.();externalProof=undefined;};
  const clearSelection=()=>{revision++;clearCoins();clearWorkflow();clearProof();selected=undefined;exchange.reset();$('selected').textContent='No account selected.';$('disconnect').hidden=true;};
  function connected(){return selected&&currentWalletAccount(selected,SuiSignTransaction,'signTransaction');}
  function showProgress(){
    const p=session?.status();
    $('progress').textContent=p?`Owner: ${p.ownerVerified?'verified':'pending'} · Guardians: ${p.guardiansVerified}/${session.policy.guardians.length} · ${p.active?'Active':'Closed or expired'}`:'No enrollment session.';
    $('enroll').disabled=!p?.allKeysVerified||!(externalOwner===session?.policy.owner||connected()&&selected.identity.address===session?.policy.owner);
    exchange.refresh();
  }
  function updateProof(){
    clearProof();showProgress();
    if(externalOwner&&session?.status().active){
      externalProof=mountExternalEnrollmentProof($('external-proof'),session,{origin:location.origin,chainIdentifier,packageId},showProgress);
      return;
    }
    if(!session?.status().active||!connected()||!proofCapable(selected))return;
    if(![session.policy.owner,...session.policy.guardians].includes(selected.identity.address))return;
    disposeProof=mountEnrollmentProof($('proof'),selected,session,showProgress);
  }
  function button(host,label,action){
    const b=document.createElement('button');b.type='button';b.textContent=label;
    b.onclick=e=>{if(e.isTrusted&&!disposed)action(b);};host.append(b);return b;
  }
  function refresh(){
    if(disposed)return;
    const wallets=registry.get().filter(capable);
    for(const [wallet,off] of listeners)if(!wallets.includes(wallet)){off();listeners.delete(wallet);}
    for(const wallet of wallets)if(!listeners.has(wallet))listeners.set(wallet,wallet.features[events].on('change',()=>{
      if(selected?.wallet===wallet)clearSelection();refresh();
    }));
    if(selected&&(!wallets.includes(selected.wallet)||!connected()))clearSelection();
    $('providers').replaceChildren();$('accounts').replaceChildren();
    for(const wallet of wallets)button($('providers'),'Connect '+wallet.name,async b=>{
      b.disabled=true;const current=revision;
      try{await wallet.features[connect].connect();if(!disposed&&current===revision)refresh();}
      catch{if(!disposed&&current===revision)$('selected').textContent='Connection not approved.';}
      finally{if(!disposed)b.disabled=false;}
    });
    for(const row of localAccounts(wallets))button($('accounts'),row.wallet.name+' · '+row.identity.address,()=>{
      if(externalOwner)discard();clearSelection();selected=row;$('selected').textContent='Selected '+row.identity.address;$('disconnect').hidden=false;$('disconnect').textContent=typeof row.wallet.features['standard:disconnect']?.disconnect==='function'?'Disconnect selected wallet':'Clear selected account';updateProof();
    });
    if(!wallets.length)$('providers').textContent='No eligible localnet Wallet Standard provider detected.';
    showProgress();
  }
  function discard(){clearWorkflow();clearProof();session?.cancel();session=undefined;externalOwner=undefined;exchange.reset();showProgress();}
  $('disconnect').onclick=async e=>{
    if(!e.isTrusted||!selected)return;
    const wallet=selected.wallet;
    // Invalidate signed bytes before awaiting provider code. Disconnect errors
    // cannot revive a discarded review, and a provider without disconnect is
    // only locally deselected (not falsely reported disconnected).
    discard();clearSelection();refresh();
    const current=revision;
    const disconnect=wallet.features['standard:disconnect'];
    if(typeof disconnect?.disconnect==='function'){
      try{await disconnect.disconnect();if(!disposed&&current===revision)refresh();}
      catch{if(!disposed&&current===revision)$('selected').textContent='Account cleared. Wallet disconnect was not confirmed.';}
    }
  };
  $('reset').onclick=e=>{if(e.isTrusted){clearCoins();discard();}};
  $('policy').oninput=()=>{clearCoins();$('amount-unit').textContent=$('policy').elements.coinType.value.trim()?'Amount in base units':'Amount in MIST';if(session)discard();};
  $('find-coins').onclick=async e=>{
    if(!e.isTrusted||disposed||!connected())return;
    clearCoins();
    const current=coinRevision,owner=selected.identity.address,fields=$('policy').elements;
    const type=fields.coinType.value.trim();
    const active=()=>!disposed&&current===coinRevision&&connected()&&selected.identity.address===owner;
    $('coin-status').textContent='Reading owned coins on this local ledger…';
    try{
      const {coins,more}=await listOwnedAssetCoins(client,{chainIdentifier,owner,type});
      if(!active())return;
      $('coin-status').textContent=coins.length
        ?'Choose one whole coin. Amounts are raw base units.'+(more?' First page only; enter an exact coin ID for other coins.':'')
        :'No nonzero matching coins on this page.'+(more?' Enter an exact coin ID for other coins.':'');
      for(const c of coins)button($('coin-choices'),'Use '+c.amount+' base units · '+c.id,()=>{
        if(!active())return;
        // A selection changes the signed scope. Never carry old proofs forward.
        clearCoins();discard();fields.coinType.value=c.type;fields.coinId.value=c.id;fields.amount.value=c.amount;
        $('amount-unit').textContent='Amount in base units';
      });
    }catch{if(active())$('coin-status').textContent='Could not confirm owned coins. Check the selected wallet, type and ledger.';}
  };
  $('policy').onsubmit=e=>{
    e.preventDefault();if(!e.isTrusted)return;
    const external=e.submitter?.id==='external-enroll-start';
    if(!external&&(!connected()||!proofCapable(selected)))return;
    const f=new FormData(e.currentTarget);
    const actor=external?String(f.get('externalOwner')).trim():selected.identity.address;
    if(external){if(!/^0x[a-f0-9]{64}$/.test(actor)||/^0x0+$/.test(actor)){$('progress').textContent='Enter an external owner address.';return;}}
    clearCoins();discard();
    if(external){clearSelection();externalOwner=actor;}
    try{
      const threshold=Number(f.get('threshold'));
      session=createLocalSuiEnrollment({origin:location.origin,chainIdentifier,packageId,owner:actor,
        destination:String(f.get('destination')).trim(),guardians:String(f.get('guardians')).trim().split(/\s+/),
        threshold,delayMs:parseLocalDelay(f.get('days'),f.get('delayUnit')),...(String(f.get('coinType')).trim()
          ?{coinType:String(f.get('coinType')).trim(),coinId:String(f.get('coinId')).trim(),amountBaseUnits:BigInt(f.get('amount'))}
          :{amountMist:BigInt(f.get('amount')),...(String(f.get('coinId')).trim()?{coinId:String(f.get('coinId')).trim()}:{})})});
      updateProof();
    }catch{externalOwner=undefined;$('progress').textContent='Invalid enrollment policy. Check addresses, amounts and quorum.';}
  };
  const openWorkflow=withEnrollment=>{
    const detached=withEnrollment&&externalOwner===session?.policy.owner&&!!externalOwner;
    if(!detached&&!connected()||withEnrollment&&(!session?.status().allKeysVerified||session.policy.owner!==(detached?externalOwner:selected?.identity.address)))return;
    clearWorkflow();clearProof();
    disposeWorkflow=mountLocalVaultWorkflow({panelHost:$('panel'),consentHost:$('consent'),submitHost:$('submit'),
      receiptHost:$('receipt'),...(detached?{detachedAccount:externalOwner}:{selection:selected}),packageId,client,chainIdentifier,
      allowEnrollment:withEnrollment,onEnrollmentConsumed:showProgress,...(withEnrollment?{enrollmentSession:session}:{})});
    $('workflow-status').textContent=withEnrollment?'Verified policy loaded. Review and sign the exact transaction.':'Select an existing vault and action.';
  };
  $('detached').oninput=()=>clearWorkflow();
  $('detached').onsubmit=e=>{
    e.preventDefault();if(!e.isTrusted||disposed)return;
    const actor=String(new FormData(e.currentTarget).get('actor')).trim();
    if(!/^0x[a-f0-9]{64}$/.test(actor)||/^0x0+$/.test(actor))return;
    if(externalOwner)discard();clearSelection();showProgress();
    disposeWorkflow=mountLocalVaultWorkflow({panelHost:$('panel'),consentHost:$('consent'),submitHost:$('submit'),
      receiptHost:$('receipt'),detachedAccount:actor,packageId,client,chainIdentifier,allowEnrollment:false});
    $('workflow-status').textContent='External CLI signing for existing vaults. No connected wallet or private key required.';
  };
  $('existing').onclick=e=>{if(e.isTrusted)openWorkflow(false);};
  $('enroll').onclick=e=>{if(e.isTrusted)openWorkflow(true);};
  for(const event of ['register','unregister'])unsubscribers.push(registry.on(event,refresh));
  refresh();
  const expiryTimer=setInterval(()=>{if(session&&!session.status().active){clearProof();showProgress();}exchange.refresh();},1000);
  return ()=>{disposed=true;clearInterval(expiryTimer);discard();clearSelection();exchange.dispose();for(const off of listeners.values())off();for(const off of unsubscribers)off();root.replaceChildren();};
}
