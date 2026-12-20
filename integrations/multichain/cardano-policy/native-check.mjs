// Native producer/follower verification of the existing spending validator.
// Only isolated testnet UTxOs from generated genesis or confirmed tx bodies.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {CML,Data,Lucid,validatorToAddress,getAddressDetails,makeAikenEvaluator,valueToAssets} from '@lucid-evolution/lucid';
import {policyClient} from './client.mjs';
import {guardedClient} from './guarded/client.mjs';

const [work,producer,follower,out,mode]=process.argv.slice(2);
assert(!mode||mode==='guarded');const guarded=mode==='guarded';
assert([producer,follower].every(x=>/^127\.0\.0\.1:\d+$/.test(x)));
assert.equal(readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(l=>l.split(':')[0].trim()).join(','),'lo');
const env=work+'/env',read=n=>JSON.parse(readFileSync(env+'/'+n+'.json'));
const shelley=read('shelley-genesis'),alonzo=read('alonzo-genesis'),conway=read('conway-genesis');
assert.equal(shelley.networkMagic,424242);
const p=shelley.protocolParams,b=BigInt;
const params={protocolMajorVersion:p.protocolVersion.major,protocolMinorVersion:p.protocolVersion.minor,minFeeA:p.minFeeA,minFeeB:p.minFeeB,maxTxSize:p.maxTxSize,maxValSize:alonzo.maxValueSize,keyDeposit:b(p.keyDeposit),poolDeposit:b(p.poolDeposit),drepDeposit:b(conway.dRepDeposit),govActionDeposit:b(conway.govActionDeposit),priceMem:alonzo.executionPrices.priceMemory,priceStep:alonzo.executionPrices.priceSteps,maxTxExMem:b(alonzo.maxTxExUnits.memory),maxTxExSteps:b(alonzo.maxTxExUnits.steps),coinsPerUtxoByte:b(Math.floor(alonzo.lovelacePerUTxOWord/8)),collateralPercentage:alonzo.collateralPercentage,maxCollateralInputs:alonzo.maxCollateralInputs,minFeeRefScriptCostPerByte:conway.minFeeRefScriptCostPerByte,costModels:{...alonzo.extraConfig.costModels,PlutusV3:conway.plutusV3CostModel}};
const slotConfig={zeroTime:Date.parse(shelley.systemStart),zeroSlot:0,slotLength:shelley.slotLength*1000};
const spec=JSON.parse(readFileSync(new URL(guarded?'./guarded/plutus.json':'./plutus.json',import.meta.url)));
const validator=spec.validators.find(v=>v.title.endsWith('.spend'));
const script={type:'PlutusV3',script:validator.compiledCode};
const address=k=>CML.EnterpriseAddress.new(0,CML.Credential.new_pub_key(k.to_public().hash())).to_address().to_bech32();
const accounts=[1,2,3].map(n=>{
 const keyFile=JSON.parse(readFileSync(env+'/utxo-keys/utxo'+n+'/utxo.skey'));
 assert.match(keyFile.cborHex,/^5820[0-9a-f]{64}$/);assert.equal(keyFile.type,'GenesisUTxOSigningKey_ed25519');
 const key=CML.PrivateKey.from_normal_bytes(Buffer.from(keyFile.cborHex.slice(4),'hex'));
 const a=address(key), txin=execFileSync(process.env.CARDANO_CLI,['conway','genesis','initial-txin','--verification-key-file',env+'/utxo-keys/utxo'+n+'/utxo.vkey','--testnet-magic','424242'],{encoding:'utf8'}).trim();
 const [txHash,index]=txin.split('#');assert.equal(index,'0');
 return {key,address:a,utxo:{txHash,outputIndex:0,address:a,assets:{lovelace:b(shelley.extraConfig.initialFunds.data[CML.Address.from_bech32(a).to_hex()])}}};
});
const [owner,g1,g2]=accounts;
const rescue={address:address(CML.PrivateKey.generate_ed25519())};
const other={address:address(CML.PrivateKey.generate_ed25519())};
const guardianKeys=[g1,g2].map(a=>getAddressDetails(a.address).paymentCredential.hash);
const utxos=new Map(accounts.map(a=>[a.utxo.txHash+'#0',a.utxo]));
const ref=u=>u.txHash+'#'+u.outputIndex;
const localProvider={
 // This is a restricted confirmed-output view, not a ledger emulator.
 // Every new outpoint is verified against the native follower by tx hash.
 getProtocolParameters:async()=>params,
 getUtxos:async a=>[...utxos.values()].filter(u=>u.address===a),
 getUtxosByOutRef:async refs=>refs.map(r=>utxos.get(ref(r))).filter(Boolean),
 getDatum:async()=>{throw Error('Only inline datum supported');}
};
// The pinned upstream SDK's local Aiken evaluator currently rejects protocol
// major 12. Use Conway v10 only to estimate budgets; add headroom. The node
// itself enforces its actual generated protocol version and cost models.
const estimate=makeAikenEvaluator();
const evaluator={name:'aiken-conway-budget-estimate',async evaluate(request){
 const results=await estimate.evaluate({...request,context:{...request.context,protocolParameters:{...request.context.protocolParameters,protocolMajorVersion:10}}});
 return results.map(r=>({...r,ex_units:{mem:Math.ceil(r.ex_units.mem*2),steps:Math.ceil(r.ex_units.steps*2)}}));
}};
const l=await Lucid(localProvider,'Custom',{presetProtocolParameters:params,slotConfig,evaluator});
const client=(guarded?guardedClient:policyClient)(l,'Custom',script),addr=validatorToAddress('Custom',script);
const evidence={phaseBComplete:false,verifiedLifecycle:false,runtime:'cardano-node 11.2.4 / cardano-cli 11.7.0.0',networkMagic:424242,validatorHash:validator.hash,genesisSha256:createHash('sha256').update(readFileSync(env+'/shelley-genesis.json')).digest('hex'),receipts:{},denials:{},ownerEnrollmentNativeMarker:guarded};
const persist=()=>writeFileSync(out,JSON.stringify(evidence,null,2)+'\n');
const peer=(...args)=>execFileSync(work+'/peer',args,{encoding:'utf8',timeout:90000,stdio:['ignore','pipe','pipe']});
const allEvents=()=>readFileSync(work+'/node1.log','utf8').split('\n').filter(l=>l.startsWith('{')).map(l=>JSON.parse(l));
const lookup=async(hash,good,bad)=>{
 for(let i=0;i<12;i++){
  try{
   const lines=peer('scan',follower,good,bad).trim().split('\n').map(JSON.parse);
   const receipt=lines.find(x=>x.transaction===good);const summary=lines.at(-1);
   if(receipt&&summary.goodFound&&!summary.badFound&&summary.tipSlot>receipt.slot)return {receipt,summary};
  }catch(e){if(e.status!==1)throw e;}await sleep(1000);
 }
 const rejected=allEvents().filter(e=>e.ns==='Mempool.RejectedTx'&&e.data.tx.txid===hash.slice(0,8));
 evidence.failure={hash,rejected};persist();throw Error('Native follower did not confirm '+hash+' '+JSON.stringify(rejected).slice(0,2000));
};
const sign=(cbor,signers)=>{
 const parsed=CML.Transaction.from_cbor_hex(cbor),body=parsed.body(),witnesses=parsed.witness_set(),list=CML.VkeywitnessList.new(),hash=CML.hash_transaction(body);
 for(const a of signers)list.add(CML.make_vkey_witness(hash,a.key));
 witnesses.set_vkeywitnesses(list);
 return CML.Transaction.new(body,witnesses,true,parsed.auxiliary_data());
};
const setWallet=a=>l.selectWallet.fromPrivateKey(a.key.to_bech32());
async function build(actor,builder,signers){
 setWallet(actor);
 const completed=await builder().setMinFee(1000000n).complete({localUPLCEval:true});
 return sign(completed.toCBOR(),signers);
}
async function submit(label,tx,negative=false){
 const hash=CML.hash_transaction(tx.body()).to_hex(),file=work+'/tx/'+label+'.cbor';
 writeFileSync(file,tx.to_cbor_bytes(),{mode:0o600});
 const offered=JSON.parse(peer('submit',producer,file));assert.equal(offered.offeredTx,hash);assert(offered.bodyRequested);
 if(negative){
  let event,included;
  for(let i=0;i<35&&!event&&!included;i++){
    event=allEvents().find(e=>e.ns==='Mempool.RejectedTx'&&e.data.tx.txid===hash.slice(0,8));
    if(!event||/already been included/.test(JSON.stringify(event.data.err.reason))){
      if(negative===phase2)event=undefined;
      try{const lines=peer('scan',follower,hash,'00'.repeat(32)).trim().split('\n').map(JSON.parse);
        const r=lines.find(x=>x.transaction===hash),summary=lines.at(-1);
        if(r&&summary.tipSlot>r.slot)included={receipt:r,summary};
      }catch(e){if(e.status!==1)throw e;}
    }
    if(!event&&!included)await sleep(500);
  }
  if(included){
    // Remote submission can be included with native phase-2 invalid flag;
    // only collateral is consumed and the ordinary outputs are not produced.
    assert.equal(negative,phase2,'phase-1 failure must not be included');
    assert.equal(included.receipt.valid,false,label+' unexpectedly valid');
    const body=tx.body(), coll=body.collateral_inputs(), observed=[];
    for(let i=0;i<coll.len();i++){const x=coll.get(i);assert(utxos.delete(x.transaction_id().to_hex()+'#'+x.index()),'unknown collateral');}
    const o=body.collateral_return();
    if(o){const u={txHash:hash,outputIndex:body.outputs().len(),address:o.address().to_bech32(),assets:valueToAssets(o.amount())};utxos.set(ref(u),u);observed.push({address:u.address,lovelace:u.assets.lovelace.toString()});}
    assert.deepEqual(observed,included.receipt.outputs);
    evidence.denials[label]={hash,offered,...included,nativePhase2Invalid:true,signedCbor:tx.to_cbor_hex()};
  } else {
    assert(event,label+' expected native rejection or invalid inclusion');
    const reasons=JSON.stringify(event.data.err.reason);
    if(!negative.test(reasons)){evidence.unexpectedDenial={label,hash,event};persist();assert.match(reasons,negative,label+' wrong native rejection reason');}
    const good=Object.values(evidence.receipts).at(-1).receipt.transaction;
    const checked=await lookup(hash,good,hash);
    evidence.denials[label]={hash,offered,event,scan:checked.summary,signedCbor:tx.to_cbor_hex()};
  }
  persist();console.log('CARDANO_DENIED',label,hash,included?'native-invalid':'mempool');return;
 }
 const confirmed=await lookup(hash,hash,'00'.repeat(32));
 assert.equal(confirmed.receipt.valid,true);
 const inputs=tx.body().inputs(),outputs=tx.body().outputs();
 for(let i=0;i<inputs.len();i++){const x=inputs.get(i);assert(utxos.delete(x.transaction_id().to_hex()+'#'+x.index()),'unknown or spent input');}
 const observed=[];
 for(let i=0;i<outputs.len();i++){
  const o=outputs.get(i),u={txHash:hash,outputIndex:i,address:o.address().to_bech32(),assets:valueToAssets(o.amount())};
  if(o.datum()?.as_datum())u.datum=o.datum().as_datum().to_cbor_hex();
  utxos.set(ref(u),u);observed.push({address:u.address,lovelace:u.assets.lovelace.toString()});
 }
 assert.deepEqual(observed,confirmed.receipt.outputs);
 evidence.receipts[label]={...confirmed,offered,signedCbor:tx.to_cbor_hex()};persist();console.log('CARDANO_CONFIRMED',label,hash,confirmed.receipt.slot);
 return hash;
}
const policy={owner:owner.address,destination:rescue.address,guardians:[g1.address,g2.address],threshold:2,delayMs:16000n};
const locked={lovelace:20000000n};
const current=()=>{const a=[...utxos.values()].filter(u=>u.address===addr);assert.equal(a.length,1);return a[0]};
const phase2=/ValidationTagMismatch|PlutusFailure|ScriptWitnessNotValidating|ScriptFailure|FailedToValidate/;
const spent=/BadInputsUTxO|BadInputsUtxo|All inputs are spent/;
const keyHash=a=>getAddressDetails(a.address).paymentCredential.hash;
function keyList(...actors){const list=CML.Ed25519KeyHashList.new();for(const a of actors)list.add(CML.Ed25519KeyHash.from_hex(keyHash(a)));return list;}
function mutate(tx,change,signers){
 const body=tx.body();change(body);const raw=CML.Transaction.new(body,tx.witness_set(),true,tx.auxiliary_data());
 return sign(raw.to_cbor_hex(),signers);
}
function changeOutput(tx,map,signers){
 const old=tx.body(),outs=CML.TransactionOutputList.new();
 const outputs=old.outputs();for(let i=0;i<outputs.len();i++)outs.add(map(outputs.get(i)));
 const body=CML.TransactionBody.new(old.inputs(),outs,old.fee());
 for(const f of ['ttl','validity_interval_start','script_data_hash','collateral_inputs','collateral_return','total_collateral','required_signers','mint','reference_inputs','network_id','auxiliary_data_hash']){const v=old[f]();if(v!==undefined&&v!==null)body['set_'+f](v);}
 for(const f of ['certs','withdrawals','voting_procedures','proposal_procedures','current_treasury_value','donation'])assert(old[f]()==null,'unexpected field '+f);
 return sign(CML.Transaction.new(body,tx.witness_set(),true,tx.auxiliary_data()).to_cbor_hex(),signers);
}
for(const a of accounts)await submit('collateral-'+a.address.slice(-10),await build(a,()=>l.newTx().pay.ToAddress(a.address,{lovelace:10000000n}),[a]));
const lastHash=()=>Object.values(evidence.receipts).at(-1).receipt.transaction;
const tip=()=>JSON.parse(peer('scan',follower,lastHash(),'00'.repeat(32)).trim().split('\n').at(-1)).tipSlot;
const time=()=>l.slotToUnixTime(tip());
const seedFor=()=>[...utxos.values()].filter(u=>u.address===owner.address&&u.assets.lovelace>50000000n).sort((a,b)=>a.assets.lovelace>b.assets.lovelace?-1:1)[0];
assert(guarded,'guarded policy required for this lifecycle');
let seed=seedFor();
const from=time(),start=from+60000;
const makeEnrollment=()=>build(owner,()=>client.enrollment(policy,locked,seed,from,start),[owner]);
await submit('unauthorizedEnrollment',mutate(await makeEnrollment(),b=>b.set_required_signers(keyList(g1)),[owner,g1]),phase2);
seed=seedFor();
await submit('duplicateEnrollment',changeOutput(await makeEnrollment(),o=>{
 if(o.address().to_bech32()!==addr)return o;
 const d=Data.from(o.datum().as_datum().to_cbor_hex());d.fields[2]=[guardianKeys[0],guardianKeys[0]];
 return CML.TransactionOutput.new(o.address(),o.amount(),CML.DatumOption.new_datum(CML.PlutusData.from_cbor_hex(Data.to(d))),o.script_ref());
},[owner]),phase2);
seed=seedFor();
await submit('enroll',await makeEnrollment());
const u0=current();assert.equal(u0.datum,client.expectedDatum(policy,start,seed));
assert.equal(u0.assets[client.markerUnit(seed)],1n);
evidence.enrollmentMarker={unit:client.markerUnit(seed),seed:ref(seed)};persist();
const oldLower=start+Number(policy.delayMs);
const makeStale=()=>build(g1,()=>client.action({spec:policy,seed,utxo:u0,actorAddresses:[g1.address,g2.address],kind:'recover',lastActiveMs:start,validFrom:oldLower,validTo:oldLower+60000}),[g1,g2]);
const hFrom=time(),until=Math.max(hFrom+30000,start+30000);
const makeHeartbeat=()=>build(owner,()=>client.action({spec:policy,seed,utxo:u0,actorAddresses:[owner.address],kind:'heartbeat',lastActiveMs:start,validFrom:hFrom,validTo:until}),[owner]);
await submit('guardianHeartbeat',mutate(await makeHeartbeat(),b=>b.set_required_signers(keyList(g1)),[owner,g1]),phase2);
const stale=await makeStale();
await submit('heartbeat',await makeHeartbeat());
const u1=current();assert.equal(u1.datum,client.expectedDatum(policy,until,seed));assert.notEqual(ref(u0),ref(u1));
assert.equal(u1.assets[client.markerUnit(seed)],1n);
const lower=until+Number(policy.delayMs),upper=lower+45000;
const makeRecover=()=>build(g1,()=>client.action({spec:policy,seed,utxo:u1,actorAddresses:[g1.address,g2.address],kind:'recover',lastActiveMs:until,validFrom:lower,validTo:upper}),[g1,g2]);
const earlyTip=tip();
assert(earlyTip<l.unixTimeToSlot(lower),'must submit immature transaction');
async function waitSlot(slot){for(let i=0;i<120&&tip()<slot;i++)await sleep(1000);assert(tip()>=slot,'native threshold not reached');}
await waitSlot(l.unixTimeToSlot(oldLower)+2);
await submit('staleSignedRecovery',stale,spent);
const resetTip=tip();assert(resetTip<l.unixTimeToSlot(lower));
await submit('earlyRecovery',mutate(await makeRecover(),b=>{b.set_validity_interval_start(BigInt(resetTip));b.set_ttl(BigInt(resetTip+100));},[g1,g2]),phase2);
await waitSlot(l.unixTimeToSlot(lower)+2);
await submit('underQuorum',mutate(await makeRecover(),b=>b.set_required_signers(keyList(g1)),[g1]),phase2);
await submit('wrongDestination',changeOutput(await makeRecover(),o=>{if(o.address().to_bech32()===rescue.address)o.set_address(CML.Address.from_bech32(other.address));return o;},[g1,g2]),phase2);
const recover=await makeRecover();
const prior=[...utxos.values()].filter(u=>u.address===rescue.address).reduce((x,u)=>x+u.assets.lovelace,0n);
assert.equal(recover.body().validity_interval_start(),BigInt(l.unixTimeToSlot(lower)));
assert.equal(recover.body().required_signers().len(),2);
await submit('recover',recover);
assert.equal([...utxos.values()].filter(u=>u.address===rescue.address).reduce((x,u)=>x+u.assets.lovelace,0n)-prior,locked.lovelace);
assert(![...utxos.values()].some(u=>u.address===addr));
await submit('freshReplay',mutate(recover,b=>b.set_ttl(b.ttl()+1n),[g1,g2]),spent);
seed=seedFor();const cStart=time(),cancelStart=cStart+30000;
await submit('enrollCancel',await build(owner,()=>client.enrollment(policy,locked,seed,cStart,cancelStart),[owner]));
const u2=current(),cFrom=time(),cTo=cFrom+30000;
const makeCancel=()=>build(owner,()=>client.action({spec:policy,seed,utxo:u2,actorAddresses:[owner.address],kind:'cancel',lastActiveMs:cancelStart,validFrom:cFrom,validTo:cTo}),[owner]);
await submit('guardianCancel',mutate(await makeCancel(),b=>b.set_required_signers(keyList(g1)),[owner,g1]),phase2);
const cancel=await makeCancel();
await submit('cancel',cancel);
assert(![...utxos.values()].some(u=>u.address===addr));
await submit('canceledReplay',mutate(cancel,b=>b.set_ttl(b.ttl()+1n),[owner]),spent);
evidence.verifiedLifecycle=true;evidence.receivedLovelace=locked.lovelace.toString();evidence.heartbeatReset=true;
evidence.phaseBComplete=false;
evidence.remaining=['Exact signed terminal replay not separately distinguished from native peer deduplication; the fresh signed transaction spends the identical consumed outpoint and is natively rejected.'];
persist();
console.log('OMEGAVAULT_CARDANO_NATIVE_POLICY '+JSON.stringify(evidence));
