import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CML,Lucid,Emulator,generateEmulatorAccountFromPrivateKey,getAddressDetails,Data,Constr,validatorToAddress,makeAikenEvaluator,scriptFromNative,mintingPolicyToId,toUnit} from '@lucid-evolution/lucid';
import {policyClient} from './client.mjs';
import {openVerifiedCardanoVault} from './verified-vault.mjs';
import {cardanoOwsRequest,cardanoOwsWitness} from './ows-witness.mjs';
import {createCardanoWitnessSession} from './witness-session.mjs';
const spec=JSON.parse(readFileSync(new URL('./plutus.json',import.meta.url)));
const script={type:'PlutusV3',script:spec.validators.find(v=>v.title.endsWith('.spend')).compiledCode};
const useOws=process.argv.includes('--ows'),ows=useOws?(await import('../ows-signer/disposable.mjs')).disposableOws():null;
function generate(){
 if(!ows)return generateEmulatorAccountFromPrivateKey({lovelace:100000000n});
 const bip=CML.Bip32PrivateKey.generate_ed25519_bip32(),secret=bip.to_raw_bytes(),key=bip.to_raw_key();
 const address=CML.EnterpriseAddress.new(0,CML.Credential.new_pub_key(key.to_public().hash())).to_address().to_bech32();
 try{ows.add('cardano',secret,address);return {address,assets:{lovelace:100000000n},privateKey:key.to_bech32(),seedPhrase:''};}
 finally{secret.fill(0);}
}
const [owner,g1,g2,rescue,other]=Array.from({length:5},generate);
const accounts=[owner,g1,g2,rescue,other],emu=new Emulator(accounts);
const l=await Lucid(emu,'Custom'),addr=validatorToAddress('Custom',script);
const hash=a=>getAddressDetails(a.address).paymentCredential.hash;
const key=a=>l.selectWallet.fromPrivateKey(a.privateKey);
const time=()=>emu.now();
const delay=45000n,locked={lovelace:20000000n};
assert(process.argv.slice(2).every(x=>['--multiasset','--ows'].includes(x)),'unknown argument');
const multiasset=process.argv.includes('--multiasset');
const mintPolicy=scriptFromNative({type:'sig',keyHash:hash(owner)});
const unit=toUnit(mintingPolicyToId(mintPolicy),Buffer.from('OMEGA-TEST').toString('hex'));
if(multiasset)locked[unit]=3n;
const client=policyClient(l,'Custom',script);
const scope={owner:owner.address,destination:rescue.address,guardians:[g1.address,g2.address],threshold:2,delayMs:delay};
const datum=t=>Data.to(new Constr(0,[hash(owner),new Constr(0,[new Constr(0,[hash(rescue)]),new Constr(1,[])]),[hash(g1),hash(g2)],2n,delay,BigInt(t)]));
const redeemer=tag=>Data.to(new Constr(tag,[]));
const receipts={},signedTxs={},evaluated={};
function externalWitness(cbor,actor){
 const req=cardanoOwsRequest(cbor),sig=ows.sign(actor.address,req);
 return cardanoOwsWitness(req,actor.address,sig);
}
async function submit(label,builder,signers,verified){
  let s=await builder.complete({localUPLCEval:true}),signed;
  if(label==='recover'){
    const session=await createCardanoWitnessSession({lucid:l,completed:s,actorAddresses:signers.map(a=>a.address),assertActive:()=>verified.status()});
    const originalWitnesses=CML.Transaction.from_cbor_hex(session.cbor).witness_set().to_cbor_hex();
    await assert.rejects(session.attach(originalWitnesses),/Only a detached/);
    const isolated=await Promise.all(signers.map(async a=>{const wallet=await Lucid(emu,'Custom');wallet.selectWallet.fromPrivateKey(a.privateKey);return wallet}));
    const witnesses=ows?signers.map(a=>externalWitness(session.cbor,a)):await Promise.all(isolated.map(wallet=>wallet.fromTx(session.cbor).partialSign.withWallet()));
    const canceledSession=await createCardanoWitnessSession({lucid:l,completed:s,actorAddresses:signers.map(a=>a.address),assertActive:()=>verified.status()});
    canceledSession.cancel();await assert.rejects(canceledSession.attach(witnesses[0]),/closed/);
    const outsider=ows?externalWitness(session.cbor,other):await s.partialSign.withPrivateKey(other.privateKey);
    await assert.rejects(session.attach(outsider),/Wrong signer/);
    const stale=await isolated[0].fromTx(signedTxs.heartbeat).partialSign.withPrivateKey(g1.privateKey);
    await assert.rejects(session.attach(stale),/transaction body/);
    await session.attach(witnesses[0]);
    await assert.rejects(session.attach(witnesses[0]),/Duplicate/);
    await assert.rejects(session.complete(),/incomplete/);
    await session.attach(witnesses[1]);
    signed=await session.complete();assert.equal(signed.toHash(),session.bodyHash);
    await assert.rejects(session.complete(),/closed/);
  }else if(ows){
    const req=cardanoOwsRequest(s.toCBOR()),raw=ows.sign(signers[0].address,req);
    await assert.rejects(async()=>cardanoOwsWitness({...req,bodyHash:'00'.repeat(32)},signers[0].address,raw),/scope changed/);
    await assert.rejects(async()=>cardanoOwsWitness(req,rescue.address,raw),/Wrong Cardano signer/);
    signed=await l.fromTx(req.unsignedHex).assemble(signers.map(a=>externalWitness(req.unsignedHex,a))).complete();
    assert.equal(signed.toHash(),req.bodyHash);
  }else{
    for(const signer of signers)s=s.sign.withPrivateKey(signer.privateKey);
    signed=await s.complete();
  }
  const cbor=signed.toCBOR();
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
const u0=await current();
const entry=(label,u,lastActiveMs)=>({cbor:signedTxs[label],outputIndex:u.outputIndex,lastActiveMs});
const open=(history,expectedScope=scope)=>openVerifiedCardanoVault({lucid:l,script,spec:expectedScope,assets:locked,history});
const root=entry('enrollment',u0,start),initial=await open([root]);
assert.equal((await initial.status()).ready,false);
await assert.rejects(open([root],{...scope,destination:other.address}),/expected policy/);
// A fabricated witness with the correct public key cannot authenticate the
// confirmed output. The body and its hash are unchanged.
const forged=CML.Transaction.from_cbor_hex(root.cbor),ws=forged.witness_set();
const witness=ws.vkeywitnesses().get(0),bad=CML.VkeywitnessList.new();
bad.add(CML.Vkeywitness.new(witness.vkey(),CML.Ed25519Signature.from_hex('00'.repeat(64))));
ws.set_vkeywitnesses(bad);
const invalid=CML.Transaction.new(forged.body(),ws,true,forged.auxiliary_data());
await assert.rejects(open([{...root,cbor:invalid.to_cbor_hex()}]),/owner witness/);
if(multiasset){assert.equal(u0.assets[unit],3n);assert.equal(await assetBalance(owner),4n);}
await assert.rejects(spend(u0,1,start,start+5000,[g1,g2],transfer(rescue)).complete({localUPLCEval:true}));
emu.awaitSlot(50);const first=time();
await assert.rejects(spend(u0,1,first,first+5000,[g1],transfer(rescue)).complete({localUPLCEval:true}));
await assert.rejects(spend(u0,1,first,first+5000,[g1,g2],transfer(other)).complete({localUPLCEval:true}));
// Sign the old outpoint independently, then prove the heartbeat invalidates
// that entire pending witness exchange before it can collect a quorum.
key(g1);
const previousRecovery=await (await initial.action({actorAddresses:[g1.address,g2.address],kind:'recover',validFrom:first,validTo:first+60000})).complete({localUPLCEval:true});
const oldSession=await createCardanoWitnessSession({lucid:l,completed:previousRecovery,actorAddresses:[g1.address,g2.address],assertActive:()=>initial.status()});
const oldPartial=ows?externalWitness(previousRecovery.toCBOR(),g1):await previousRecovery.partialSign.withWallet();
const until=first+5000;
key(owner);await submit('heartbeat',await initial.action({actorAddresses:[owner.address],kind:'heartbeat',validFrom:first,validTo:until}),[owner]);
const u1=await current();assert.notEqual(u1.txHash,u0.txHash);
await assert.rejects(initial.status(),/spent or absent/);
await assert.rejects(oldSession.attach(oldPartial),/spent or absent/);
const following=entry('heartbeat',u1,until),active=await open([root,following]);
assert.equal((await active.status()).ready,false);
await assert.rejects(open([following]),/Enrollment root/);
await assert.rejects(open([root,{...root,lastActiveMs:start}]),/lineage/);
assert.throws(()=>client.action({spec:{...scope,destination:other.address},utxo:u1,actorAddresses:[g1.address,g2.address],kind:'recover',lastActiveMs:until,validFrom:until+10000,validTo:until+15000}),/datum/);
await assert.rejects(spend(u1,1,first,until,[g1,g2],transfer(rescue)).complete({localUPLCEval:true}));
emu.awaitSlot(60);const ready=time(),before=await balance(rescue),assetBefore=await assetBalance(rescue);
if(multiasset){
 await assert.rejects(spend(u1,1,ready,ready+60000,[g1,g2],b=>b.pay.ToAddress(rescue.address,{lovelace:locked.lovelace,[unit]:2n})).complete({localUPLCEval:true}));
 await assert.rejects(spend(u1,1,ready,ready+60000,[g1,g2],b=>b.pay.ToAddress(rescue.address,{lovelace:locked.lovelace})).complete({localUPLCEval:true}));
}
assert.equal((await active.status()).ready,true);
key(g1);await submit('recover',await active.action({actorAddresses:[g1.address,g2.address],kind:'recover',validFrom:ready,validTo:ready+60000}),[g1,g2],active);
await assert.rejects(active.status(),/spent or absent/);
assert.equal(await balance(rescue)-before,locked.lovelace);assert.equal((await l.utxosAt(addr)).length,0);if(multiasset)assert.equal(await assetBalance(rescue)-assetBefore,3n);
await assert.rejects(async()=>emu.submitTx(signedTxs.recover),/input|spent|utxo|UTxO/i);assert.equal(await balance(rescue)-before,locked.lovelace);
key(owner);const cancelStart=time();await submit('enrollmentCancel',client.enrollment(scope,locked,cancelStart),[owner]);
const u2=await current();await assert.rejects(spend(u2,2,time(),time()+5000,[g1],transfer(owner)).complete({localUPLCEval:true}));
const assetBeforeCancel=await assetBalance(owner);
const cancelRoot=entry('enrollmentCancel',u2,cancelStart);
await assert.rejects(open([root,cancelRoot]),/lineage/);
const cancellable=await open([cancelRoot]);
key(owner);await submit('cancel',await cancellable.action({actorAddresses:[owner.address],kind:'cancel',validFrom:time(),validTo:time()+5000}),[owner]);
await assert.rejects(cancellable.status(),/spent or absent/);assert.equal((await l.utxosAt(addr)).length,0);
if(multiasset){assert.equal(await assetBalance(owner)-assetBeforeCancel,3n);assert.equal(await assetBalance(rescue)-assetBefore,3n);}
// Direct deposits are physically possible but cannot impersonate enrollment.
key(other);const donationTime=time(),donated={lovelace:locked.lovelace};
await submit('unverifiedDeposit',l.newTx().pay.ToContract(addr,{kind:'inline',value:datum(donationTime)},donated),[other]);
const donation=await current();
await assert.rejects(openVerifiedCardanoVault({lucid:l,script,spec:scope,assets:donated,history:[entry('unverifiedDeposit',donation,donationTime)]}),/Missing owner required signer/);
console.log('OMEGAVAULT_CARDANO_EMULATOR '+JSON.stringify({receipts,evaluated,independentWalletWitnessAssembly:true,nonKeyWitnessRejected:true,canceledWitnessSessionRejected:true,heartbeatInvalidatedWitnessSession:true,wrongWitnessRejected:true,staleWitnessRejected:true,duplicateWitnessRejected:true,incompleteWitnessQuorumRejected:true,ownerWitnessVerified:true,forgedWitnessRejected:true,unverifiedDepositRejectedByClient:true,heartbeatLineageVerified:true,spentTipRejected:true,wrongExpectedPolicyRejected:true,signedReplayRejected:true,receivedLovelace:String(locked.lovelace),...(multiasset?{nativeAsset:unit,minted:'7',receivedNativeAsset:'3',canceledNativeAsset:'3',partialPayoutRejected:true,omittedAssetRejected:true}:{}),earlyRejected:true,quorumRejected:true,wrongDestinationRejected:true,heartbeatReset:true,guardianCancelRejected:true,validatorHash:spec.validators[0].hash,...(ows?{independentNativeSigner:'open-wallet-standard-1.4.5',changedReviewRejected:true,wrongOwsSignerRejected:true}:{})}));

ows?.dispose();
