import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Lucid,Emulator,generateEmulatorAccountFromPrivateKey,getAddressDetails,Data,Constr,validatorToAddress,makeAikenEvaluator,scriptFromNative,mintingPolicyToId,toUnit} from '@lucid-evolution/lucid';
import {policyClient} from './client.mjs';
const spec=JSON.parse(readFileSync(new URL('./plutus.json',import.meta.url)));
const script={type:'PlutusV3',script:spec.validators.find(v=>v.title.endsWith('.spend')).compiledCode};
const [owner,g1,g2,rescue,other]=Array.from({length:5},()=>generateEmulatorAccountFromPrivateKey({lovelace:100000000n}));
const accounts=[owner,g1,g2,rescue,other],emu=new Emulator(accounts);
const l=await Lucid(emu,'Custom'),addr=validatorToAddress('Custom',script);
const hash=a=>getAddressDetails(a.address).paymentCredential.hash;
const key=a=>l.selectWallet.fromPrivateKey(a.privateKey);
const time=()=>emu.now();
const delay=10000n,locked={lovelace:20000000n};
assert(process.argv.slice(2).every(x=>x==='--multiasset'),'unknown argument');
const multiasset=process.argv.includes('--multiasset');
const mintPolicy=scriptFromNative({type:'sig',keyHash:hash(owner)});
const unit=toUnit(mintingPolicyToId(mintPolicy),Buffer.from('OMEGA-TEST').toString('hex'));
if(multiasset)locked[unit]=3n;
const client=policyClient(l,'Custom',script);
const scope={owner:owner.address,destination:rescue.address,guardians:[g1.address,g2.address],threshold:2,delayMs:delay};
const datum=t=>Data.to(new Constr(0,[hash(owner),new Constr(0,[new Constr(0,[hash(rescue)]),new Constr(1,[])]),[hash(g1),hash(g2)],2n,delay,BigInt(t)]));
const redeemer=tag=>Data.to(new Constr(tag,[]));
const receipts={},signedTxs={},evaluated={};
async function submit(label,builder,signers){
  let s=await builder.complete({localUPLCEval:true});
  for(const signer of signers)s=s.sign.withPrivateKey(signer.privateKey);
  const signed=await s.complete();const cbor=signed.toCBOR();
  if(['heartbeat','recover','cancel'].includes(label)){
    const cfg=l.config(),utxos=(await Promise.all([...accounts.map(a=>a.address),addr].map(a=>l.utxosAt(a)))).flat();
    const results=await makeAikenEvaluator().evaluate({tx:cbor,additionalUTxOs:utxos,
      context:{network:'Custom',slotConfig:cfg.slotConfig,protocolParameters:cfg.protocolParameters,costModels:cfg.costModels}});
    assert.equal(results.length,1);assert.equal(results[0].redeemer_tag,'spend');evaluated[label]=results[0].ex_units;
  }
  const id=await signed.submit();await emu.awaitTx(id);receipts[label]=id;signedTxs[label]=cbor;return id;
}
const current=async()=>{const u=await l.utxosAt(addr);assert.equal(u.length,1);return u[0]};
const spend=(u,tag,from,to,signers,out)=>{key(signers[0]);let b=l.newTx().collectFrom([u],redeemer(tag)).attach.SpendingValidator(script);
  for(const a of signers)b=b.addSignerKey(hash(a));
  if(from!==undefined)b=b.validFrom(from);
  if(to!==undefined)b=b.validTo(to);
  return out(b);
};
const transfer=(to)=>b=>b.pay.ToAddress(to.address,locked);
const balance=async a=>(await l.utxosAt(a.address)).reduce((s,u)=>s+u.assets.lovelace,0n);
key(owner);
for(const a of [owner,g1,g2,other]){
  key(a);await submit('collateral-'+hash(a),l.newTx().pay.ToAddress(a.address,{lovelace:10000000n}),[a]);
}
const assetBalance=async a=>(await l.utxosAt(a.address)).reduce((s,u)=>s+(u.assets[unit]??0n),0n);
if(multiasset){
 key(owner);
 await submit('mint',l.newTx().mintAssets({[unit]:7n}).attach.MintingPolicy(mintPolicy).pay.ToAddress(owner.address,{lovelace:2000000n,[unit]:7n}),[owner]);
 assert.equal(await assetBalance(owner),7n);
}
const start=time();key(owner);await submit('enrollment',client.enrollment(scope,locked,start),[owner]);
const u0=await current();if(multiasset){assert.equal(u0.assets[unit],3n);assert.equal(await assetBalance(owner),4n);}
await assert.rejects(spend(u0,1,start,start+5000,[g1,g2],transfer(rescue)).complete({localUPLCEval:true}));
emu.awaitSlot(15);const first=time();
await assert.rejects(spend(u0,1,first,first+5000,[g1],transfer(rescue)).complete({localUPLCEval:true}));
await assert.rejects(spend(u0,1,first,first+5000,[g1,g2],transfer(other)).complete({localUPLCEval:true}));
const until=first+5000;
key(owner);await submit('heartbeat',client.action({spec:scope,utxo:u0,actorAddresses:[owner.address],kind:'heartbeat',lastActiveMs:start,validFrom:first,validTo:until}),[owner]);
const u1=await current();assert.notEqual(u1.txHash,u0.txHash);
assert.throws(()=>client.action({spec:{...scope,destination:other.address},utxo:u1,actorAddresses:[g1.address,g2.address],kind:'recover',lastActiveMs:until,validFrom:until+10000,validTo:until+15000}),/datum/);
await assert.rejects(spend(u1,1,first,until,[g1,g2],transfer(rescue)).complete({localUPLCEval:true}));
emu.awaitSlot(20);const ready=time(),before=await balance(rescue),assetBefore=await assetBalance(rescue);
if(multiasset){
 await assert.rejects(spend(u1,1,ready,ready+60000,[g1,g2],b=>b.pay.ToAddress(rescue.address,{lovelace:locked.lovelace,[unit]:2n})).complete({localUPLCEval:true}));
 await assert.rejects(spend(u1,1,ready,ready+60000,[g1,g2],b=>b.pay.ToAddress(rescue.address,{lovelace:locked.lovelace})).complete({localUPLCEval:true}));
}
key(g1);await submit('recover',client.action({spec:scope,utxo:u1,actorAddresses:[g1.address,g2.address],kind:'recover',lastActiveMs:until,validFrom:ready,validTo:ready+60000}),[g1,g2]);
assert.equal(await balance(rescue)-before,locked.lovelace);assert.equal((await l.utxosAt(addr)).length,0);if(multiasset)assert.equal(await assetBalance(rescue)-assetBefore,3n);
await assert.rejects(async()=>emu.submitTx(signedTxs.recover),/input|spent|utxo|UTxO/i);assert.equal(await balance(rescue)-before,locked.lovelace);
key(owner);const cancelStart=time();await submit('enrollmentCancel',client.enrollment(scope,locked,cancelStart),[owner]);
const u2=await current();await assert.rejects(spend(u2,2,time(),time()+5000,[g1],transfer(owner)).complete({localUPLCEval:true}));
const assetBeforeCancel=await assetBalance(owner);
key(owner);await submit('cancel',client.action({spec:scope,utxo:u2,actorAddresses:[owner.address],kind:'cancel',lastActiveMs:cancelStart,validFrom:time(),validTo:time()+5000}),[owner]);assert.equal((await l.utxosAt(addr)).length,0);
if(multiasset){assert.equal(await assetBalance(owner)-assetBeforeCancel,3n);assert.equal(await assetBalance(rescue)-assetBefore,3n);}
console.log('OMEGAVAULT_CARDANO_EMULATOR '+JSON.stringify({receipts,evaluated,signedReplayRejected:true,receivedLovelace:String(locked.lovelace),...(multiasset?{nativeAsset:unit,minted:'7',receivedNativeAsset:'3',canceledNativeAsset:'3',partialPayoutRejected:true,omittedAssetRejected:true}:{}),earlyRejected:true,quorumRejected:true,wrongDestinationRejected:true,heartbeatReset:true,guardianCancelRejected:true,validatorHash:spec.validators[0].hash}));
