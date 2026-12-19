import {amountLabel} from './coin-type.mjs';
import {parseLocalDelay,formatLocalDelay} from './delay.mjs';
import {prepareLocalReview} from './wallet-review.mjs';
import {vaultAction} from './vault-actions.mjs';
import {readVault,readVaultStatus} from './vault-state.mjs';

// Mount once per wallet session. The host supplies trusted deployment details,
// a read-only client and a review callback. No signing or submission here.
export function mountVaultPanel(host,{packageId,account,client,review,chainIdentifier,onInvalidate,prepareEnrollment,enrollmentPolicy,allowEnrollment=true}) {
  if (client.network !== 'localnet' || typeof review !== 'function')
    throw Error('Requires a disposable localnet wallet session');
  const root=host.shadowRoot ?? host.attachShadow({mode:'open'});
  root.innerHTML=`<style>
    *{box-sizing:border-box}section{font:15px/1.55 system-ui;color:#152f3a;background:#f4f8f7;
    padding:clamp(16px,4vw,32px);max-width:680px;border:1px solid #cdded9;border-radius:18px}
    header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between}
    small{color:#076652;font-weight:700}h2{margin:10px 0 4px;font:600 26px/1.25 system-ui}
    label{display:block;font-weight:600;margin-top:12px}fieldset{border:0;margin:0;padding:0;min-width:0}
    input,textarea,select,button{font:inherit;padding:10px 12px;width:100%;border-radius:8px;
    border:1px solid #abc1bf;background:white;color:inherit}button{background:#075e53;color:white;
    cursor:pointer;margin-top:20px;font-weight:650}button:disabled{opacity:.55}
    output,pre{white-space:pre-wrap;overflow-wrap:anywhere;display:block;margin:10px 0;font-size:13px}
    pre:empty,output:empty{display:none}pre{background:white;padding:14px;border-radius:8px}
    [hidden]{display:none}</style>
    <section><header><strong>OmegaVault</strong><small>SUI · LOCALNET ONLY</small></header>
    <h2>Recovery vault</h2><output id="account"></output>
    <form><label>Action<select name="kind"><option value="enroll">Enroll test coin</option>
    <option value="heartbeat">Reset timer and clear approvals</option>
    <option value="approve">Approve this recovery round</option>
    <option value="recover">Recover to fixed destination</option>
    <option value="cancel">Cancel and return funds to owner</option></select></label>
    <fieldset><label><span id="enroll-unit">Amount in MIST</span><input name="amountMist" required pattern="[0-9]+"></label>
    <label id="asset-type" hidden>Coin type<input name="coinType" readonly disabled></label>
    <label id="asset-id" hidden>Whole owned coin ID<input name="coinId" readonly disabled></label>
    <label>Fixed recovery destination<input name="destination" required></label>
    <label>Guardian addresses, one per line<textarea rows="3" name="guardians" required></textarea></label>
    <label>Required approvals<input name="threshold" required pattern="[0-9]+"></label>
    <label>Inactivity period<input name="days" required pattern="[0-9]+"></label>
    <label>Inactivity unit<select name="delayUnit"><option value="days">Days</option><option value="seconds">Seconds (localnet)</option><option value="milliseconds">Milliseconds (localnet)</option></select></label></fieldset>
    <label hidden>Vault ID<input name="vault" disabled required></label>
    <button type="button" id="inspect" hidden>Read current vault status</button><output id="snapshot" aria-live="polite"></output>
    <pre></pre><button type="submit">Prepare unsigned transaction</button>
    <output role="status"></output></form></section>`;
  const form=root.querySelector('form'), fields=form.elements;
  const status=root.querySelector('[role=status]'), summary=root.querySelector('pre');
  root.getElementById('account').textContent='Wallet '+account;
  const inspect=root.getElementById('inspect'), snapshot=root.getElementById('snapshot');
  let revision=0, pending;
  function invalidate() {
    revision++;
    pending?.cancel();
    pending=undefined;snapshot.textContent='';
    onInvalidate?.();
  }
  function updateForm(){
    invalidate();
    const enroll=fields.kind.value==='enroll';
    const group=root.querySelector('fieldset');
    group.hidden=group.disabled=!enroll;
    fields.vault.parentElement.hidden=fields.vault.disabled=enroll;
    inspect.hidden=enroll;
    summary.textContent=status.textContent='';
  }
  form.oninput=updateForm;
  if(!allowEnrollment){fields.kind.querySelector('[value=enroll]').remove();fields.kind.value='heartbeat';updateForm();}
  if(enrollmentPolicy){
    const p=enrollmentPolicy;
    fields.amountMist.value=p.scope.amountMist??p.scope.amountBaseUnits;
    if(p.scope.coinType){
      root.getElementById('enroll-unit').textContent='Amount in base units';
      root.getElementById('asset-type').hidden=root.getElementById('asset-id').hidden=false;
      fields.coinType.disabled=fields.coinId.disabled=false;
      fields.coinType.value=p.scope.coinType;fields.coinId.value=p.scope.coinId;
    }
    fields.destination.value=p.destination;
    fields.guardians.value=p.guardians.join('\n');fields.threshold.value=String(p.threshold);
    const delay=formatLocalDelay(p.delayMs);
    fields.days.value=delay.value;fields.delayUnit.value=delay.unit;fields.delayUnit.disabled=true;
    for(const name of ['amountMist','destination','guardians','threshold','days'])fields[name].readOnly=true;
  }
  inspect.onclick=async event=>{
    if(!event.isTrusted||fields.kind.value==='enroll')return;
    invalidate();const current=revision;
    summary.textContent=status.textContent='';snapshot.textContent='Reading local vault…';
    inspect.disabled=true;
    try{
      const v=await readVaultStatus(client,packageId,fields.vault.value.trim(),account,chainIdentifier);
      if(current!==revision)return;
      const {state}=v;
      snapshot.textContent=[
        'Vault '+state.id,'Ledger clock '+v.clockMs+' ms','Recovery round '+state.round,
        'Approvals '+state.approvals.length+'/'+state.threshold+' required ('+state.guardians.length+' enrolled)',
        v.eligible?'Inactivity met':'Inactivity not yet met',
        v.quorum?'Guardian quorum met':'Guardian quorum not yet met',
        v.recoverable?'Recovery conditions met at read':'Recovery conditions not met at read',
        'Selected wallet: '+v.role+(v.role==='Guardian'?(v.approved?' (already approved)':' (not approved)'):''),
        'Fixed destination '+state.destination,'Amount '+amountLabel(state.funds.balance,state.coinType),
        'Snapshot only. The chain rechecks all conditions at execution.'
      ].join('\n');
    }catch{if(current===revision)snapshot.textContent='Could not read the exact local vault and Clock.';}
    finally{inspect.disabled=false;}
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    invalidate();
    const current=revision;
    if(!allowEnrollment&&fields.kind.value==='enroll')return;
    const f=Object.fromEntries(new FormData(form));
    const button=root.querySelector('button[type=submit]');
    button.disabled=true;
    summary.textContent='';
    status.textContent='Preparing review…';
    try {
      const state=f.kind==='enroll'?null:await readVault(client,packageId,f.vault.trim());
      if (current!==revision) return;
      const action=state?{kind:f.kind,vault:state.id,round:BigInt(state.round),coinType:state.coinType}:
        {kind:f.kind,...(enrollmentPolicy?.scope.coinType?{coinType:f.coinType,coinId:f.coinId,amountBaseUnits:BigInt(f.amountMist)}:{amountMist:BigInt(f.amountMist)}),destination:f.destination.trim(),
         guardians:f.guardians.trim().split(/\s+/),threshold:BigInt(f.threshold),
         delayMs:parseLocalDelay(f.days,fields.delayUnit.value)};
      const tx=f.kind==='enroll'&&prepareEnrollment?await prepareEnrollment(action):vaultAction(packageId,account,action);
      if(current!==revision)return;
      const details=[
        'Action    '+f.kind,
        'Amount    '+amountLabel(state?.funds.balance ?? action.amountMist ?? action.amountBaseUnits,state?.coinType??action.coinType),
        ...(action.coinId?['Whole coin    '+action.coinId]:[]),
        'Owner    '+(state?.owner ?? account),
        'Recovery destination    '+(state?.destination ?? action.destination),
        'Required approvals    '+(state?.threshold ?? action.threshold),
        'Guardians    '+(state?.guardians ?? action.guardians).join('\n'),
        'Inactivity    '+(state?.delay_ms ?? action.delayMs)+' ms',
        ...(state ? ['Vault    '+state.id,'Round    '+state.round,
          'Approvals    '+state.approvals.length,
          'Eligible from    '+(BigInt(state.eligible_ms)<=8640000000000000n ? new Date(Number(state.eligible_ms)).toISOString() : state.eligible_ms+' ms since epoch')] : []),
        'Package    '+packageId,
        'Wallet    '+account
      ].join('\n');
      summary.textContent=details;
      if (chainIdentifier) {
        const request=await prepareLocalReview({client,transaction:tx,account,chainIdentifier});
        if (current!==revision) { request.cancel(); return; }
        pending=request;
        summary.textContent+='\nTransaction    '+request.digest;
        await review({request,details,state,kind:f.kind});
      } else {
        await review({transaction:tx,details});
      }
      if (current===revision) status.textContent='Ready for review. Check your wallet before approving.';
    } catch {
      if (current===revision) invalidate(); else return;
      status.textContent='Could not prepare review. Check the addresses, policy and local vault.';
    } finally {button.disabled=false;}
  };
  return ()=>{ invalidate(); root.replaceChildren(); };
}
